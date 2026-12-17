//! Generic OIDC SSO routes: provider setup, account linking, sign-in and the
//! internal mailbox-token introspection listener for the bundled Dovecot.
//!
//! Public:
//! - `GET  /api/auth/providers`                 enabled providers for the sign-in page
//! - `GET  /api/auth/oidc/{provider}/start`     start sign-in
//! - `GET  /api/auth/oidc/{provider}/callback`  provider returns from linking or sign-in
//!
//! Signed-in:
//! - `GET  /api/auth/sso/status`                which enabled providers are linked
//! - `POST /api/auth/oidc/{provider}/link`      start linking (re-auth + CSRF)
//! - `POST /api/auth/oidc/{provider}/unlink`    remove the link (re-auth + CSRF)
//!
//! Internal (separate listener, shared secret):
//! - `POST /internal/sso/introspect`            Dovecot XOAUTH2 introspection
//!
//! Administration:
//! - `GET/POST /api/admin/sso/providers`
//! - `PUT/DELETE /api/admin/sso/providers/{id}`

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Path, Query};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Extension, Json, Router};
use base64::Engine;
use serde::{Deserialize, Serialize};
use tower_governor::GovernorLayer;
use tower_governor::governor::GovernorConfigBuilder;

use crate::auth::oidc::{self, STATE_TTL_SECS};
use crate::auth::session::{AuthMethod, SessionState};
use crate::calendar::http::PrivateHosts;
use crate::config::AppConfig;
use crate::db;
use crate::db::server::OidcProviderRecord;
use crate::db::pool::DbPoolManager;
use crate::routes::AppServices;

const COOKIE_SECURE: &str = "__Host-rav_oidc_signin";
const COOKIE_PLAIN: &str = "rav_oidc_signin";

fn cookie_name(secure: bool) -> &'static str {
    // __Host- needs Secure, Path=/ and no Domain. Plain-http development gets
    // the unprefixed name (browsers drop a __Host- cookie without Secure).
    if secure { COOKIE_SECURE } else { COOKIE_PLAIN }
}

fn cookie_value(nonce: &str, verifier: &str) -> String {
    format!("{nonce}.{verifier}")
}

fn nonce_cookie(headers: &HeaderMap, secure: bool) -> Option<String> {
    let prefix = format!("{}=", cookie_name(secure));
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| {
            let kv = kv.trim();
            kv.strip_prefix(&prefix).map(str::to_string)
        })
}

fn set_cookie(nonce: &str, verifier: &str, secure: bool, max_age: i64) -> String {
    let secure_attr = if secure { " Secure;" } else { "" };
    format!(
        "{}={}; HttpOnly;{secure_attr} SameSite=Lax; Path=/; Max-Age={max_age}",
        cookie_name(secure),
        cookie_value(nonce, verifier)
    )
}

fn clear_cookie(secure: bool) -> String {
    let secure_attr = if secure { " Secure;" } else { "" };
    format!(
        "{}=; HttpOnly;{secure_attr} SameSite=Lax; Path=/; Max-Age=0",
        cookie_name(secure)
    )
}

fn redirect(location: &str, cookies: Vec<String>) -> Response {
    let mut res = (StatusCode::SEE_OTHER, [(header::LOCATION, location.to_string())]).into_response();
    for c in cookies {
        if let Ok(v) = axum::http::HeaderValue::from_str(&c) {
            res.headers_mut().append(header::SET_COOKIE, v);
        }
    }
    res
}

fn frontend_base(config: &AppConfig) -> String {
    config.base_path.clone().unwrap_or_default()
}

pub(crate) fn public_url(config: &AppConfig) -> Option<String> {
    let origin = config.webauthn_rp_origin.as_deref()?.trim().trim_end_matches('/');
    if origin.is_empty() {
        return None;
    }
    let base = config.base_path.as_deref().unwrap_or("").trim_end_matches('/');
    Some(format!("{origin}{base}"))
}

fn suggested_redirect_uri(config: &AppConfig, provider_id: &str) -> Option<String> {
    Some(format!("{}/api/auth/oidc/{}/callback", public_url(config)?, provider_id))
}

fn error_json(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({ "error": { "message": message, "status": status.as_u16() } }))).into_response()
}

fn admin_error(status: StatusCode, message: &str) -> Response {
    error_json(status, message)
}

/// Percent-encode a value for a query parameter or safe redirect Location.
fn query_value(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

/// Only same-site frontend paths may be used as the return target after a
/// provider confirmation step.
fn safe_return_to(raw: &str, base: &str) -> Option<String> {
    if raw.is_empty()
        || raw.len() > 2048
        || raw.contains('\\')
        || raw.chars().any(|c| c.is_control())
        || raw.starts_with("//")
    {
        return None;
    }
    let root = format!("{base}/");
    raw.starts_with(&root).then(|| raw.to_string())
}

/// Public list for the sign-in page: only enabled providers, and only when
/// this server has the bundled-Dovecot SSO mailbox path. Without it a linked
/// identity could sign into Rave but not its mailbox; external primary IMAP
/// servers keep their own mailbox password (docs/sso.md).
pub async fn providers(services: AppServices) -> Json<serde_json::Value> {
    let list: Vec<serde_json::Value> = if services.config.sso_mailbox_enabled() && !services.config.demo.mode {
        oidc::providers_from_db(&services.server_db, true)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|p| serde_json::json!({ "id": p.id, "display_name": p.display_name }))
            .collect()
    } else {
        Vec::new()
    };
    Json(serde_json::json!({ "providers": list }))
}

/// Start a sign-in with an enabled provider.
pub async fn start(
    Path(provider_id): Path<String>,
    services: AppServices,
    crate::routes::SecureCookies(secure): crate::routes::SecureCookies,
) -> Response {
    let base = frontend_base(&services.config);
    let encoded_provider = query_value(&provider_id);
    let unavailable = || redirect(&format!("{base}/?sso_login=unavailable&provider={encoded_provider}"), vec![]);
    if !services.config.sso_mailbox_enabled() || services.config.demo.mode {
        return unavailable();
    }
    let provider = match oidc::provider_from_db(&services.server_db, &provider_id).await {
        Ok(Some(p)) if p.enabled => p,
        _ => return unavailable(),
    };
    let discovery = match oidc::discovery(&provider).await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC provider discovery failed");
            return unavailable();
        }
    };
    let (nonce, verifier, challenge) = oidc::new_flow();
    let Some(state) = oidc::seal_state(&nonce, "login", &provider.id, "") else { return unavailable() };
    let url = oidc::auth_url(&provider, &discovery, &state, &nonce, &challenge, None);
    redirect(&url, vec![set_cookie(&base, &nonce, &verifier, secure, STATE_TTL_SECS)])
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct ReauthState {
    account_id: String,
    user_hash: String,
    return_to: String,
}

pub async fn callback(
    Path(provider_id): Path<String>,
    services: AppServices,
    client: super::sessions::Client,
    crate::routes::SecureCookies(secure): crate::routes::SecureCookies,
    Query(q): Query<CallbackQuery>,
    headers: HeaderMap,
) -> Response {
    callback_for(&provider_id, services, client, secure, q, headers).await
}

async fn callback_for(
    provider_id: &str,
    services: AppServices,
    client: super::sessions::Client,
    secure: bool,
    q: CallbackQuery,
    headers: HeaderMap,
) -> Response {
    let config = services.config.clone();
    let base = frontend_base(&config);
    let clear = clear_cookie(secure);
    let encoded_provider = query_value(provider_id);
    // Decode the sealed state before any provider lookup or token exchange so
    // failures can return to the page that started the flow (Settings for
    // linking/re-confirmation, the sign-in page for sign-in).
    let opened = q.state.as_deref().and_then(oidc::open_state);
    let purpose = opened
        .as_ref()
        .filter(|o| o.provider == provider_id)
        .map(|o| o.purpose.clone())
        .unwrap_or_default();
    let link_failed = |reason: &str| {
        tracing::warn!(provider = provider_id, reason, "OIDC link did not complete");
        redirect(&format!("{base}/mail?sso=link_failed&provider={encoded_provider}#/settings/security"), vec![clear.clone()])
    };
    let reauth_failed = |reason: &str| {
        tracing::warn!(provider = provider_id, reason, "OIDC re-confirmation did not complete");
        redirect(&format!("{base}/mail?sso=reauth_failed&provider={encoded_provider}#/settings/security"), vec![clear.clone()])
    };
    let login_failed = |reason: &str| {
        tracing::warn!(provider = provider_id, reason, "OIDC sign-in did not complete");
        redirect(&format!("{base}/?sso_login={reason}&provider={encoded_provider}"), vec![clear.clone()])
    };
    let fail = |reason: &str| match purpose.as_str() {
        "link" => link_failed(reason),
        "reauth" => reauth_failed(reason),
        _ => login_failed(reason),
    };
    let provider = match oidc::provider_from_db(&services.server_db, provider_id).await {
        Ok(Some(p)) if p.enabled => p,
        _ => return fail("unavailable"),
    };
    if q.error.is_some() {
        return fail("cancelled");
    }
    let Some(code) = q.code.as_deref() else { return fail("failed") };
    let Some(opened) = opened else { return fail("expired") };
    if opened.provider != provider.id
        || !matches!(opened.purpose.as_str(), "link" | "login" | "reauth")
    {
        return fail("expired");
    }
    let cookie = nonce_cookie(&headers, secure);
    let Some((nonce, verifier)) = cookie.as_deref().and_then(|c| c.split_once('.')) else { return fail("expired") };
    if opened.nonce != nonce {
        return fail("expired");
    }
    let mut link_session = None;
    if opened.purpose == "link" {
        let parts: Vec<&str> = opened.extra.split('\t').collect();
        if parts.len() != 2 {
            return link_failed("failed");
        }
        let (expected_user, account_id) = (parts[0], parts[1]);
        let has_session_cookies = crate::auth::middleware::cookie_value_from_headers(&headers, crate::auth::middleware::BROWSER_COOKIE).is_some()
            || headers
                .get_all(header::COOKIE)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .any(|v| v.split(';').any(|c| c.trim().starts_with("rav_session_")));
        let session = match crate::auth::middleware::session_from_headers(&services.store, &headers, account_id) {
            Some(s) => Some(s),
            None if !has_session_cookies => services.store.get_session_for_account(account_id),
            None => None,
        };
        let Some(session) = session else {
            return link_failed("session");
        };
        if session.user_hash != expected_user {
            return link_failed("session");
        }
        if services.db_pool_manager.flags().is_disabled(&session.email) {
            return link_failed("session");
        }
        link_session = Some(session);
    }
    let discovery = match oidc::discovery(&provider).await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC provider discovery failed");
            return fail("unavailable");
        }
    };
    let tokens = match oidc::exchange_code(&provider, &discovery, code, verifier).await {
        Ok(t) => t,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC token exchange failed");
            return fail("failed");
        }
    };
    let user = match oidc::authenticate(&provider, &discovery, &tokens, &opened.nonce).await {
        Ok(u) => u,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC identity validation failed");
            return fail("failed");
        }
    };

    if opened.purpose == "link" {
        let Some(refresh) = tokens.refresh_token else {
            tracing::warn!(provider = %provider.id, "OIDC provider returned no refresh token; ask for offline_access");
            return link_failed("failed");
        };
        let Some(session) = link_session else { return link_failed("session") };
        let Some(sealed) = oidc::seal_refresh(&refresh) else { return link_failed("failed") };
        let link = db::server::OidcLink {
            provider_id: provider.id.clone(),
            issuer: user.issuer,
            subject: user.subject,
            user_hash: session.user_hash.clone(),
            login: session.email.clone(),
            email: user.email.filter(|e| !e.is_empty()),
            refresh_sealed: Some(sealed),
        };
        match oidc::save_oidc_link_locked(&services.server_db, link, oidc::now()).await {
            Ok(()) => redirect(&format!("{base}/mail?sso=connected&provider={encoded_provider}#/settings/security"), vec![clear]),
            Err(e) => {
                tracing::warn!(provider = %provider.id, error = %e, "OIDC link refused");
                // The newly issued token is not stored: do not leave it valid.
                oidc::revoke(&provider, &refresh).await;
                redirect(&format!("{base}/mail?sso=link_failed&provider={encoded_provider}#/settings/security"), vec![clear])
            }
        }
    } else if opened.purpose == "reauth" {
        let extra: ReauthState = match serde_json::from_str(&opened.extra) {
            Ok(v) => v,
            Err(_) => return reauth_failed("failed"),
        };
        if !services.store.has_session_for(&extra.account_id, &extra.user_hash) {
            return reauth_failed("expired");
        }
        let found = db::server::with_server_db(&services.server_db, {
            let issuer = user.issuer.clone();
            let subject = user.subject.clone();
            move |c| db::server::find_oidc_link_by_subject(c, &issuer, &subject)
        })
        .await;
        let link = match found {
            Ok(Some(l))
                if l.provider_id == provider.id
                    && l.user_hash == extra.user_hash
                    && services.store.has_session_for(&extra.account_id, &extra.user_hash) =>
            {
                l
            }
            Ok(_) => return reauth_failed("unlinked"),
            Err(e) => {
                tracing::warn!(provider = %provider.id, error = %e, "Could not read the OIDC link");
                return reauth_failed("failed");
            }
        };
        if let Err(e) = oidc::check_link_account_active(&config, &services.server_db, services.db_pool_manager.flags(), &link).await {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC re-confirmation account is not active");
            return reauth_failed("unavailable");
        }
        if let Some(refresh) = tokens.refresh_token.as_deref() {
            let Some(sealed) = oidc::seal_refresh(refresh) else { return reauth_failed("failed") };
            match oidc::store_link_refresh_token(&services.server_db, &link.issuer, &link.subject, sealed).await {
                Ok(true) => {}
                Ok(false) => return reauth_failed("unlinked"),
                Err(e) => {
                    tracing::warn!(provider = %provider.id, error = %e, "Could not store the rotated OIDC refresh token");
                    return reauth_failed("failed");
                }
            }
        }
        services.admin.stamp(&extra.account_id, std::time::Instant::now());
        let target = safe_return_to(&extra.return_to, &base)
            .unwrap_or_else(|| format!("{base}/mail#/settings/security"));
        redirect(&target, vec![clear])
    } else {
        // Sign-in: only a subject already linked to an existing Rave account
        // can enter. No account or link is created here.
        if !config.sso_mailbox_enabled() || config.demo.mode {
            return login_failed("unavailable");
        }
        let found = db::server::with_server_db(&services.server_db, {
            let issuer = user.issuer.clone();
            let subject = user.subject.clone();
            move |c| db::server::find_oidc_link_by_subject(c, &issuer, &subject)
        })
        .await;
        let link = match found {
            Ok(Some(l)) if l.provider_id == provider.id => l,
            Ok(_) => return login_failed("unlinked"),
            Err(e) => {
                tracing::warn!(provider = %provider.id, error = %e, "Could not read the OIDC link");
                return login_failed("failed");
            }
        };
        if let Err(e) = oidc::check_link_account_active(&config, &services.server_db, services.db_pool_manager.flags(), &link).await {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC sign-in account is not active");
            return login_failed("unavailable");
        }
        if let Some(refresh) = tokens.refresh_token.as_deref() {
            let Some(sealed) = oidc::seal_refresh(refresh) else { return login_failed("failed") };
            match oidc::store_link_refresh_token(&services.server_db, &link.issuer, &link.subject, sealed).await {
                Ok(true) => {}
                Ok(false) => return login_failed("unlinked"),
                Err(e) => {
                    tracing::warn!(provider = %provider.id, error = %e, "Could not store the rotated OIDC refresh token");
                    return login_failed("failed");
                }
            }
        } else if oidc::open_refresh(&link.refresh_sealed).is_none() {
            return login_failed("failed");
        }
        let scope = crate::users::login_case::Scope::for_server(&config, &link.imap_host, link.imap_port, link.imap_tls);
        let resolved = match crate::users::login_case::resolve(&config, &services.server_db, &link.login, scope).await {
            Ok(r) => r,
            Err(e) => {
                tracing::warn!(provider = %provider.id, error = %e, "OIDC sign-in account resolution failed");
                return login_failed("unavailable");
            }
        };
        let server = super::auth::EffectiveServerConfig::from_stored(
            link.imap_host.clone(),
            link.imap_port,
            link.imap_tls,
            link.smtp_host.clone(),
            link.smtp_port,
            link.smtp_tls,
        );
        let body = super::auth::LoginRequest {
            email: link.login.clone(),
            password: String::new(),
            remember: false,
            imap_host: None,
            imap_port: None,
            imap_tls: None,
            smtp_host: None,
            smtp_port: None,
            smtp_tls: None,
            browser_id: super::auth::extract_browser_id(&headers),
            totp_code: None,
            passkey_assertion: None,
        };
        let Some(mail_secret) = oidc::encode_mail_secret(&provider.id, &link.issuer, &link.subject) else {
            return login_failed("failed");
        };
        let created = super::auth::create_login_session(
            body,
            server,
            &services,
            &client.info,
            &resolved,
            (AuthMethod::Oidc, Some(mail_secret)),
            secure,
        )
        .await;
        if created.status() != StatusCode::CREATED {
            tracing::warn!(provider = %provider.id, status = %created.status(), "OIDC sign-in session was not created");
            return login_failed("failed");
        }
        let mut cookies: Vec<String> = created
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect();
        cookies.push(clear);
        redirect(&format!("{base}/mail"), cookies)
    }
}

pub async fn status(
    Extension(session): Extension<SessionState>,
    services: AppServices,
) -> Json<serde_json::Value> {
    let providers = oidc::providers_from_db(&services.server_db, true).await.unwrap_or_default();
    let mut list = Vec::new();
    for p in providers {
        let linked = db::server::with_server_db(&services.server_db, {
            let user_hash = session.user_hash.clone();
            let id = p.id.clone();
            move |c| db::server::find_oidc_link_by_user(c, &user_hash, &id)
        })
        .await
        .ok()
        .flatten();
        list.push(match linked {
            Some(l) => serde_json::json!({
                "id": p.id, "display_name": p.display_name, "linked": true, "email": l.email, "mailbox": l.login
            }),
            None => serde_json::json!({
                "id": p.id, "display_name": p.display_name, "linked": false, "email": null, "mailbox": null
            }),
        });
    }
    Json(serde_json::json!({ "providers": list }))
}

pub async fn link(
    Path(provider_id): Path<String>,
    Extension(session): Extension<SessionState>,
    services: AppServices,
    crate::routes::SecureCookies(secure): crate::routes::SecureCookies,
) -> Response {
    link_for(&provider_id, session, services, secure).await
}

async fn link_for(provider_id: &str, session: SessionState, services: AppServices, secure: bool) -> Response {
    let provider = match oidc::provider_from_db(&services.server_db, provider_id).await {
        Ok(Some(p)) if p.enabled => p,
        _ => return admin_error(StatusCode::NOT_FOUND, "SSO provider is not enabled"),
    };
    let discovery = match oidc::discovery(&provider).await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC provider discovery failed");
            return admin_error(StatusCode::SERVICE_UNAVAILABLE, "Could not reach the SSO provider");
        }
    };
    let (nonce, verifier, challenge) = oidc::new_flow();
    let extra = [session.user_hash.clone(), session.account_id.clone()].join("\t");
    let Some(state) = oidc::seal_state(&nonce, "link", &provider.id, &extra) else {
        return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start SSO linking");
    };
    let url = oidc::auth_url(&provider, &discovery, &state, &nonce, &challenge, Some(&session.email));
    let mut res = Json(serde_json::json!({ "url": url })).into_response();
    if let Ok(v) = axum::http::HeaderValue::from_str(&set_cookie(&nonce, &verifier, secure, STATE_TTL_SECS)) {
        res.headers_mut().insert(header::SET_COOKIE, v);
    }
    res
}

#[derive(Deserialize)]
pub struct ReauthStartRequest {
    #[serde(default)]
    pub return_to: Option<String>,
}

/// `POST /api/auth/oidc/{provider}/reauth`: start a fresh identity-provider
/// confirmation for the current OIDC session. The callback stamps the admin
/// re-authentication TTL without replacing the mailbox session.
pub async fn reauth_start(
    Path(provider_id): Path<String>,
    Extension(session): Extension<SessionState>,
    services: AppServices,
    crate::routes::SecureCookies(secure): crate::routes::SecureCookies,
    Json(body): Json<ReauthStartRequest>,
) -> Response {
    if session.auth_method != AuthMethod::Oidc {
        return admin_error(StatusCode::BAD_REQUEST, "Only an SSO session can confirm with its identity provider");
    }
    let Some(linked_provider) = oidc::mail_provider(&session.password) else {
        return admin_error(StatusCode::BAD_REQUEST, "This SSO session has no linked provider");
    };
    if linked_provider != provider_id {
        return admin_error(StatusCode::BAD_REQUEST, "That SSO provider is not the one this session signed in with");
    }
    let provider = match oidc::provider_from_db(&services.server_db, &provider_id).await {
        Ok(Some(p)) if p.enabled => p,
        _ => return admin_error(StatusCode::NOT_FOUND, "SSO provider is not enabled"),
    };
    let discovery = match oidc::discovery(&provider).await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC provider discovery failed");
            return admin_error(StatusCode::SERVICE_UNAVAILABLE, "Could not reach the SSO provider");
        }
    };
    let base = frontend_base(&services.config);
    let return_to = body
        .return_to
        .filter(|r| safe_return_to(r, &base).is_some())
        .unwrap_or_else(|| format!("{base}/mail#/settings/security"));
    let extra = match serde_json::to_string(&ReauthState {
        account_id: session.account_id.clone(),
        user_hash: session.user_hash.clone(),
        return_to,
    }) {
        Ok(v) => v,
        Err(_) => return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start SSO confirmation"),
    };
    let (nonce, verifier, challenge) = oidc::new_flow();
    let Some(state) = oidc::seal_state(&nonce, "reauth", &provider.id, &extra) else {
        return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start SSO confirmation");
    };
    let url = oidc::auth_url(&provider, &discovery, &state, &nonce, &challenge, Some(&session.email));
    let mut res = Json(serde_json::json!({ "url": url })).into_response();
    if let Ok(v) = axum::http::HeaderValue::from_str(&set_cookie(&base, &nonce, &verifier, secure, STATE_TTL_SECS)) {
        res.headers_mut().insert(header::SET_COOKIE, v);
    }
    res
}

pub async fn unlink(
    Path(provider_id): Path<String>,
    Extension(session): Extension<SessionState>,
    services: AppServices,
) -> Response {
    unlink_for(&provider_id, session, services).await
}

async fn unlink_for(
    provider_id: &str,
    session: SessionState,
    services: AppServices,
) -> Response {
    let existing = db::server::with_server_db(&services.server_db, {
        let user_hash = session.user_hash.clone();
        let id = provider_id.to_string();
        move |c| db::server::find_oidc_link_by_user(c, &user_hash, &id)
    })
    .await
    .ok()
    .flatten();
    let removed = db::server::with_server_db(&services.server_db, {
        let user_hash = session.user_hash.clone();
        let id = provider_id.to_string();
        move |c| db::server::delete_oidc_link(c, &user_hash, &id)
    })
    .await;
    match removed {
        Ok(removed) => {
            services.store.revoke_oidc_sessions_for_provider(&session.user_hash, provider_id);
            if let Some(link) = existing
                && let Some(sealed) = link.refresh_sealed.as_deref()
                && let Some(refresh) = oidc::open_refresh(sealed)
                && let Ok(Some(provider)) = oidc::provider_from_db(&services.server_db, &link.provider_id).await
            {
                oidc::revoke(&provider, &refresh).await;
            }
            Json(serde_json::json!({ "removed": removed })).into_response()
        }
        Err(e) => {
            tracing::error!(error = %e, "Could not delete the OIDC link");
            error_json(StatusCode::INTERNAL_SERVER_ERROR, "An internal error occurred")
        }
    }
}

// ---- Internal: Dovecot mailbox-token introspection -------------------------

/// State of Rave's internal SSO introspection listener (not on the public API
/// router). Dovecot sends Rave's short-lived signed mailbox tokens here.
pub struct InternalSso {
    pub config: Arc<AppConfig>,
    pub server_db: Arc<db::server::ServerDb>,
    pub db_pool_manager: Arc<DbPoolManager>,
}

/// The internal introspection router: POST with a small body cap, rate
/// limited per source address, and its own shared secret.
pub fn internal_router(state: Arc<InternalSso>) -> Router {
    let governor = GovernorConfigBuilder::default()
        .period(Duration::from_millis(20))
        .burst_size(300)
        .finish()
        .expect("valid governor config");
    Router::new()
        .route("/internal/sso/introspect", post(introspect))
        .layer(axum::extract::DefaultBodyLimit::max(8 * 1024))
        .layer(GovernorLayer::new(governor))
        .layer(Extension(state))
}

#[derive(Deserialize)]
pub struct IntrospectForm {
    token: Option<String>,
}

fn basic_credentials(headers: &HeaderMap) -> Option<(String, String)> {
    let raw = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Basic ")?
        .trim();
    let decoded = base64::engine::general_purpose::STANDARD.decode(raw).ok()?;
    let text = String::from_utf8(decoded).ok()?;
    let (user, pass) = text.split_once(':')?;
    Some((user.to_string(), pass.to_string()))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Whether the request's HTTP Basic password is the shared secret from
/// `SSO_INTROSPECT_SECRET_FILE`. The file is read on every request.
fn introspect_secret_matches(config: &AppConfig, headers: &HeaderMap) -> bool {
    let Some(path) = config.sso_introspect_secret_file.as_deref().map(str::trim).filter(|p| !p.is_empty()) else {
        return false;
    };
    let Ok(secret) = std::fs::read_to_string(path) else { return false };
    let secret = secret.trim();
    if secret.is_empty() {
        return false;
    }
    let Some((user, pass)) = basic_credentials(headers) else { return false };
    user == "dovecot" && constant_time_eq(pass.as_bytes(), secret.as_bytes())
}

/// `POST /internal/sso/introspect`: Dovecot's OAuth2 passdb asks whether a
/// Rave mailbox token is active and which mailbox it opens. Only an enrolled,
/// non-disabled, non-deleted directory account linked to the identity gets a
/// username back. The response never carries provider tokens or secrets.
pub async fn introspect(
    Extension(state): Extension<Arc<InternalSso>>,
    headers: HeaderMap,
    axum::Form(form): axum::Form<IntrospectForm>,
) -> Response {
    if !introspect_secret_matches(&state.config, &headers) {
        tracing::warn!(reason = "unauthorized", "SSO mailbox introspection refused");
        return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({ "active": false }))).into_response();
    }
    let Some(token) = form.token.filter(|t| !t.is_empty()) else {
        tracing::warn!(reason = "missing_token", "SSO mailbox introspection inactive");
        return Json(serde_json::json!({ "active": false })).into_response();
    };
    let token = match oidc::verify_mailbox_token(&token) {
        Ok(t) => t,
        Err(e) => {
            tracing::warn!(reason = %e, "SSO mailbox introspection inactive");
            return Json(serde_json::json!({ "active": false })).into_response();
        }
    };
    let link = match db::server::with_server_db(&state.server_db, {
        let issuer = token.issuer.clone();
        let subject = token.subject.clone();
        move |c| db::server::find_oidc_link_by_subject(c, &issuer, &subject)
    })
    .await
    {
        Ok(Some(link)) => link,
        Ok(None) => {
            tracing::warn!(reason = "not_linked", "SSO mailbox introspection inactive");
            return Json(serde_json::json!({ "active": false })).into_response();
        }
        Err(e) => {
            tracing::warn!(error = %e, "Could not read the SSO link for mailbox introspection");
            return Json(serde_json::json!({ "active": false })).into_response();
        }
    };
    if link.provider_id != token.provider
        || link.user_hash != token.user_hash
        || link.login != token.login
    {
        tracing::warn!(reason = "token_mismatch", "SSO mailbox introspection inactive");
        return Json(serde_json::json!({ "active": false })).into_response();
    }
    match oidc::provider_from_db(&state.server_db, &token.provider).await {
        Ok(Some(provider)) if provider.enabled => {}
        _ => {
            tracing::warn!(reason = "provider_disabled", "SSO mailbox introspection inactive");
            return Json(serde_json::json!({ "active": false })).into_response();
        }
    }
    if let Err(e) = oidc::check_link_account_active(
        &state.config,
        &state.server_db,
        state.db_pool_manager.flags(),
        &link,
    )
    .await
    {
        tracing::warn!(reason = %e, "SSO mailbox introspection inactive");
        return Json(serde_json::json!({ "active": false })).into_response();
    }
    Json(serde_json::json!({ "active": true, "username": link.login })).into_response()
}

// ---- Administration: configured providers ---------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AdminProviderView {
    id: String,
    display_name: String,
    issuer: String,
    client_id: String,
    redirect_uri: String,
    scopes: String,
    enabled: bool,
    has_secret: bool,
    created_at: i64,
    updated_at: i64,
    suggested_redirect_uri: Option<String>,
}

fn provider_view(config: &AppConfig, record: OidcProviderRecord) -> AdminProviderView {
    AdminProviderView {
        suggested_redirect_uri: suggested_redirect_uri(config, &record.id),
        id: record.id,
        display_name: record.display_name,
        issuer: record.issuer,
        client_id: record.client_id,
        redirect_uri: record.redirect_uri,
        scopes: record.scopes,
        enabled: record.enabled,
        has_secret: record.client_secret_sealed.is_some(),
        created_at: record.created_at,
        updated_at: record.updated_at,
    }
}

pub async fn admin_list(services: AppServices) -> Result<Json<serde_json::Value>, Response> {
    let records = db::server::with_server_db(&services.server_db, db::server::list_oidc_providers)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "Could not list OIDC providers");
            admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not read SSO providers")
        })?;
    let providers: Vec<AdminProviderView> = records.into_iter().map(|r| provider_view(&services.config, r)).collect();
    Ok(Json(serde_json::json!({
        "providers": providers,
        "suggestedRedirectUriTemplate": public_url(&services.config).map(|u| format!("{u}/api/auth/oidc/{{id}}/callback")),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProviderPayload {
    #[serde(default)]
    id: String,
    display_name: String,
    issuer: String,
    client_id: String,
    #[serde(default)]
    client_secret: String,
    #[serde(default)]
    clear_secret: bool,
    redirect_uri: String,
    scopes: String,
    #[serde(default = "default_enabled")]
    enabled: bool,
}

fn default_enabled() -> bool {
    true
}

fn valid_provider_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id.as_bytes().first().is_some_and(|b| b.is_ascii_alphanumeric())
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

fn validate_payload(payload: &AdminProviderPayload, policy: &PrivateHosts) -> Result<(), &'static str> {
    if payload.display_name.trim().is_empty() || payload.display_name.len() > 100 {
        return Err("Display name is required");
    }
    if !oidc::valid_endpoint_url(policy, &payload.issuer) {
        return Err("Issuer must be an https URL (private hosts need OIDC_ALLOWED_PRIVATE_HOSTS)");
    }
    if payload.client_id.trim().is_empty() {
        return Err("Client ID is required");
    }
    if !oidc::valid_redirect_uri(&payload.redirect_uri) {
        return Err("Redirect URI must be an absolute http(s) URL with a host and path");
    }
    if !payload.scopes.split_whitespace().any(|s| s == "openid") {
        return Err("Scopes must include openid");
    }
    Ok(())
}

fn policy_or_error(services: &AppServices) -> Result<PrivateHosts, Response> {
    oidc::private_hosts(&services.config).map_err(|e| {
        tracing::error!(error = %e, "OIDC_ALLOWED_PRIVATE_HOSTS is invalid");
        admin_error(StatusCode::SERVICE_UNAVAILABLE, "SSO configuration is not available")
    })
}

pub async fn admin_create(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Json(payload): Json<AdminProviderPayload>,
) -> Result<Json<serde_json::Value>, Response> {
    let id = payload.id.trim().to_string();
    if !valid_provider_id(&id) {
        return Err(admin_error(StatusCode::BAD_REQUEST, "Provider ID must use lower-case letters, digits, - or _"));
    }
    let policy = policy_or_error(&services)?;
    validate_payload(&payload, &policy).map_err(|m| admin_error(StatusCode::BAD_REQUEST, m))?;
    let saved = save_admin_provider(&services, &id, payload, None).await?;
    crate::routes::admin::log_action(&services, &session.email, "add_sso_provider", &id).await;
    Ok(saved)
}

pub async fn admin_update(
    Path(id): Path<String>,
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Json(payload): Json<AdminProviderPayload>,
) -> Result<Json<serde_json::Value>, Response> {
    if !valid_provider_id(&id) {
        return Err(admin_error(StatusCode::BAD_REQUEST, "Invalid provider ID"));
    }
    let policy = policy_or_error(&services)?;
    validate_payload(&payload, &policy).map_err(|m| admin_error(StatusCode::BAD_REQUEST, m))?;
    let existing = db::server::with_server_db(&services.server_db, {
        let id = id.clone();
        move |c| db::server::get_oidc_provider(c, &id)
    })
    .await
    .map_err(|e| {
        tracing::error!(error = %e, "Could not read OIDC provider");
        admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not read SSO provider")
    })?;
    let Some(existing) = existing else {
        return Err(admin_error(StatusCode::NOT_FOUND, "SSO provider not found"));
    };
    let saved = save_admin_provider(&services, &id, payload, Some(existing)).await?;
    crate::routes::admin::log_action(&services, &session.email, "update_sso_provider", &id).await;
    Ok(saved)
}

async fn save_admin_provider(
    services: &AppServices,
    id: &str,
    payload: AdminProviderPayload,
    existing: Option<OidcProviderRecord>,
) -> Result<Json<serde_json::Value>, Response> {
    let now = oidc::now();
    let (created_at, old_seal) = existing
        .as_ref()
        .map(|e| (e.created_at, e.client_secret_sealed.clone()))
        .unwrap_or((now, None));
    let secret = payload.client_secret.trim();
    let sealed = if payload.clear_secret {
        None
    } else if !secret.is_empty() {
        Some(oidc::seal_secret(secret).ok_or_else(|| admin_error(StatusCode::SERVICE_UNAVAILABLE, "SSO encryption is not available"))?)
    } else {
        old_seal
    };
    let issuer = payload.issuer.trim().trim_end_matches('/').to_string();
    let issuer_changed = existing
        .as_ref()
        .is_some_and(|old| old.issuer.trim_end_matches('/') != issuer);
    if issuer_changed {
        // Links belong to the old issuer's identity; revoke their tokens
        // while the old provider configuration is still in place.
        revoke_provider_links(services, id).await;
    }
    let record = OidcProviderRecord {
        id: id.to_string(),
        display_name: payload.display_name.trim().to_string(),
        issuer,
        client_id: payload.client_id.trim().to_string(),
        client_secret_sealed: sealed,
        redirect_uri: payload.redirect_uri.trim().to_string(),
        scopes: payload.scopes.split_whitespace().collect::<Vec<_>>().join(" "),
        enabled: payload.enabled,
        created_at,
        updated_at: now,
    };
    if existing.is_some() {
        db::server::with_server_db(&services.server_db, move |c| db::server::save_oidc_provider(c, &record))
            .await
            .map_err(|e| {
                tracing::error!(error = %e, provider = %id, "Could not save OIDC provider");
                admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not save SSO provider")
            })?;
    } else {
        let created = db::server::with_server_db(&services.server_db, move |c| db::server::create_oidc_provider(c, &record))
            .await
            .map_err(|e| {
                tracing::error!(error = %e, provider = %id, "Could not save OIDC provider");
                admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not save SSO provider")
            })?;
        if !created {
            return Err(admin_error(StatusCode::CONFLICT, "An SSO provider with this ID already exists"));
        }
    }
    if issuer_changed {
        services.store.revoke_all_oidc_sessions_for_provider(id);
    }
    let saved = db::server::with_server_db(&services.server_db, {
        let id = id.to_string();
        move |c| db::server::get_oidc_provider(c, &id)
    })
    .await
    .ok()
    .flatten();
    let provider = saved.map(|r| provider_view(&services.config, r));
    Ok(Json(serde_json::json!({ "provider": provider })))
}

pub async fn admin_delete(
    Path(id): Path<String>,
    Extension(session): Extension<SessionState>,
    services: AppServices,
) -> Result<Json<serde_json::Value>, Response> {
    let removed = db::server::with_server_db(&services.server_db, {
        let id = id.clone();
        move |c| db::server::delete_oidc_provider(c, &id)
    })
    .await
    .map_err(|e| {
        tracing::error!(error = %e, provider = %id, "Could not delete OIDC provider");
        admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not delete SSO provider")
    })?;
    if removed {
        crate::routes::admin::log_action(&services, &session.email, "delete_sso_provider", &id).await;
    }
    services.store.revoke_all_oidc_sessions_for_provider(&id);
    Ok(Json(serde_json::json!({ "removed": removed })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signin_cookie_uses_host_prefix_and_root_path() {
        let cookie = set_cookie("nonce", "verifier", true, 600);
        assert!(cookie.starts_with("__Host-rav_oidc_signin=nonce.verifier;"), "{cookie}");
        assert!(cookie.contains(" Secure;"), "{cookie}");
        assert!(cookie.contains("Path=/;"), "{cookie}");
        assert!(cookie.contains(" Max-Age=600"), "{cookie}");
        let cookie = set_cookie("nonce", "verifier", false, 600);
        assert!(cookie.starts_with("rav_oidc_signin=nonce.verifier;"), "{cookie}");
        assert!(cookie.contains("Path=/;"), "{cookie}");
        let cleared = clear_cookie(true);
        assert!(cleared.starts_with("__Host-rav_oidc_signin=;"), "{cleared}");
        assert!(cleared.contains("Path=/;"), "{cleared}");
        assert!(cleared.contains("Max-Age=0"), "{cleared}");
    }
}
