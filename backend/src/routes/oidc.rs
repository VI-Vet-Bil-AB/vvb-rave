//! Generic OIDC SSO provider configuration and account-linking routes.
//!
//! Public:
//! - `GET  /api/auth/oidc/{provider}/callback`  provider returns from linking
//!
//! Signed-in:
//! - `GET  /api/auth/sso/status`                which enabled providers are linked
//! - `POST /api/auth/oidc/{provider}/link`      start linking (re-auth + CSRF)
//! - `POST /api/auth/oidc/{provider}/unlink`    remove the link (re-auth + CSRF)
//!
//! Administration:
//! - `GET/POST /api/admin/sso/providers`
//! - `PUT/DELETE /api/admin/sso/providers/{id}`

use axum::extract::{Path, Query};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::oidc::{self, STATE_TTL_SECS};
use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::db;
use crate::db::server::OidcProviderRecord;
use crate::routes::AppServices;

const COOKIE: &str = "rav_oidc_signin";

fn cookie_value(nonce: &str, verifier: &str) -> String {
    format!("{nonce}.{verifier}")
}

fn nonce_cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| {
            let kv = kv.trim();
            kv.strip_prefix(&format!("{COOKIE}=")).map(str::to_string)
        })
}

fn set_cookie(base: &str, nonce: &str, verifier: &str, secure: bool, max_age: i64) -> String {
    let secure = if secure { " Secure;" } else { "" };
    format!(
        "{COOKIE}={}; HttpOnly;{secure} SameSite=Lax; Path={base}/api/auth; Max-Age={max_age}",
        cookie_value(nonce, verifier)
    )
}

fn clear_cookie(base: &str, secure: bool) -> String {
    let secure = if secure { " Secure;" } else { "" };
    format!(
        "{COOKIE}=; HttpOnly;{secure} SameSite=Lax; Path={base}/api/auth; Max-Age=0"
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

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub async fn callback(
    Path(provider_id): Path<String>,
    services: AppServices,
    crate::routes::SecureCookies(secure): crate::routes::SecureCookies,
    Query(q): Query<CallbackQuery>,
    headers: HeaderMap,
) -> Response {
    callback_for(&provider_id, services, secure, q, headers).await
}

async fn callback_for(
    provider_id: &str,
    services: AppServices,
    secure: bool,
    q: CallbackQuery,
    headers: HeaderMap,
) -> Response {
    let config = services.config.clone();
    let base = frontend_base(&config);
    let clear = clear_cookie(&base, secure);
    let failed = |reason: &str| {
        tracing::warn!(provider = provider_id, reason, "OIDC link did not complete");
        redirect(&format!("{base}/mail?sso=link_failed&provider={provider_id}#/settings/security"), vec![clear.clone()])
    };
    let provider = match oidc::provider_from_db(&services.server_db, provider_id).await {
        Ok(Some(p)) if p.enabled => p,
        _ => return failed("unavailable"),
    };
    if q.error.is_some() {
        return failed("cancelled");
    }
    let (Some(code), Some(state)) = (q.code.as_deref(), q.state.as_deref()) else { return failed("failed") };
    let Some(opened) = oidc::open_state(state) else { return failed("expired") };
    if opened.provider != provider.id {
        return failed("expired");
    }
    let cookie = nonce_cookie(&headers);
    let Some((nonce, verifier)) = cookie.as_deref().and_then(|c| c.split_once('.')) else { return failed("expired") };
    if opened.nonce != nonce {
        return failed("expired");
    }
    let discovery = match oidc::discovery(&provider).await {
        Ok(d) => d,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC provider discovery failed");
            return failed("unavailable");
        }
    };
    let tokens = match oidc::exchange_code(&provider, &discovery, code, verifier).await {
        Ok(t) => t,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC token exchange failed");
            return failed("failed");
        }
    };
    let user = match oidc::authenticate(&provider, &discovery, &tokens, &opened.nonce).await {
        Ok(u) => u,
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC identity validation failed");
            return failed("failed");
        }
    };

    if opened.purpose != "link" {
        return failed("failed");
    }
    let Some(refresh) = tokens.refresh_token else {
        tracing::warn!(provider = %provider.id, "OIDC provider returned no refresh token; ask for offline_access");
        return redirect(&format!("{base}/mail?sso=link_failed&provider={provider_id}#/settings/security"), vec![clear]);
    };
    let parts: Vec<&str> = opened.extra.split('\t').collect();
    if parts.len() != 8 {
        return failed("failed");
    }
    let Some(sealed) = oidc::seal_refresh(&refresh) else { return failed("failed") };
    let link = db::server::OidcLink {
        provider_id: provider.id.clone(),
        issuer: user.issuer,
        subject: user.subject,
        user_hash: parts[0].to_string(),
        login: parts[1].to_string(),
        email: user.email,
        imap_host: parts[2].to_string(),
        imap_port: parts[3].parse().unwrap_or(993),
        imap_tls: parts[4] == "1",
        smtp_host: parts[5].to_string(),
        smtp_port: parts[6].parse().unwrap_or(587),
        smtp_tls: parts[7] == "1",
        refresh_sealed: sealed,
    };
    match db::server::with_server_db(&services.server_db, move |c| db::server::save_oidc_link(c, &link, oidc::now())).await {
        Ok(()) => redirect(&format!("{base}/mail?sso=connected&provider={provider_id}#/settings/security"), vec![clear]),
        Err(e) => {
            tracing::warn!(provider = %provider.id, error = %e, "OIDC link refused");
            // The newly issued token is not stored: do not leave it valid.
            oidc::revoke(&provider, &refresh).await;
            redirect(&format!("{base}/mail?sso=link_failed&provider={provider_id}#/settings/security"), vec![clear])
        }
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
    let extra = [
        session.user_hash.clone(),
        session.email.clone(),
        session.imap_host.clone(),
        session.imap_port.to_string(),
        if session.imap_tls { "1" } else { "0" }.to_string(),
        session.smtp_host.clone(),
        session.smtp_port.to_string(),
        if session.smtp_tls { "1" } else { "0" }.to_string(),
    ]
    .join("\t");
    let Some(state) = oidc::seal_state(&nonce, "link", &provider.id, &extra) else {
        return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not start SSO linking");
    };
    let url = oidc::auth_url(&provider, &discovery, &state, &nonce, &challenge, Some(&session.email));
    let mut res = Json(serde_json::json!({ "url": url })).into_response();
    let base = frontend_base(&services.config);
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
    .await;
    let existing = match existing {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "Could not read the OIDC link");
            return error_json(StatusCode::INTERNAL_SERVER_ERROR, "An internal error occurred");
        }
    };
    let removed = db::server::with_server_db(&services.server_db, {
        let user_hash = session.user_hash.clone();
        let id = provider_id.to_string();
        move |c| db::server::delete_oidc_link(c, &user_hash, &id)
    })
    .await;
    let removed = match removed {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "Could not delete the OIDC link");
            return error_json(StatusCode::INTERNAL_SERVER_ERROR, "An internal error occurred");
        }
    };
    if let Some(link) = existing
        && let Some(refresh) = oidc::open_refresh(&link.refresh_sealed)
        && let Ok(Some(provider)) = oidc::provider_from_db(&services.server_db, &link.provider_id).await
    {
        oidc::revoke(&provider, &refresh).await;
    }
    Json(serde_json::json!({ "removed": removed })).into_response()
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

fn valid_public_url(value: &str) -> bool {
    oidc::valid_endpoint_url(value)
}

fn validate_payload(payload: &AdminProviderPayload) -> Result<(), &'static str> {
    if payload.display_name.trim().is_empty() || payload.display_name.len() > 100 {
        return Err("Display name is required");
    }
    if !valid_public_url(&payload.issuer) {
        return Err("Issuer must be an https URL (http is only allowed for 127.0.0.1)");
    }
    if payload.client_id.trim().is_empty() {
        return Err("Client ID is required");
    }
    if !valid_public_url(&payload.redirect_uri) {
        return Err("Redirect URI must be an https URL (http is only allowed for 127.0.0.1)");
    }
    if !payload.scopes.split_whitespace().any(|s| s == "openid") {
        return Err("Scopes must include openid");
    }
    Ok(())
}

pub async fn admin_create(
    services: AppServices,
    Json(payload): Json<AdminProviderPayload>,
) -> Result<Json<serde_json::Value>, Response> {
    let id = payload.id.trim().to_string();
    if !valid_provider_id(&id) {
        return Err(admin_error(StatusCode::BAD_REQUEST, "Provider ID must use lower-case letters, digits, - or _"));
    }
    validate_payload(&payload).map_err(|m| admin_error(StatusCode::BAD_REQUEST, m))?;
    save_admin_provider(&services, &id, payload, None).await
}

pub async fn admin_update(
    Path(id): Path<String>,
    services: AppServices,
    Json(payload): Json<AdminProviderPayload>,
) -> Result<Json<serde_json::Value>, Response> {
    if !valid_provider_id(&id) {
        return Err(admin_error(StatusCode::BAD_REQUEST, "Invalid provider ID"));
    }
    validate_payload(&payload).map_err(|m| admin_error(StatusCode::BAD_REQUEST, m))?;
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
    save_admin_provider(&services, &id, payload, Some(existing)).await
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
    if let Some(old) = &existing
        && old.issuer.trim_end_matches('/') != issuer
    {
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

/// Best-effort revocation of every stored refresh token of a provider.
async fn revoke_provider_links(services: &AppServices, provider_id: &str) {
    let Ok(Some(provider)) = oidc::provider_from_db(&services.server_db, provider_id).await else { return };
    let links = match db::server::with_server_db(&services.server_db, {
        let id = provider_id.to_string();
        move |c| db::server::list_oidc_links_by_provider(c, &id)
    })
    .await
    {
        Ok(links) => links,
        Err(e) => {
            tracing::warn!(provider = provider_id, error = %e, "Could not read OIDC links for revocation");
            return;
        }
    };
    for link in links {
        if let Some(refresh) = oidc::open_refresh(&link.refresh_sealed) {
            oidc::revoke(&provider, &refresh).await;
        }
    }
}

pub async fn admin_delete(
    Path(id): Path<String>,
    services: AppServices,
) -> Result<Json<serde_json::Value>, Response> {
    revoke_provider_links(&services, &id).await;
    let removed = db::server::with_server_db(&services.server_db, {
        let id = id.clone();
        move |c| db::server::delete_oidc_provider(c, &id)
    })
    .await
    .map_err(|e| {
        tracing::error!(error = %e, provider = %id, "Could not delete OIDC provider");
        admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not delete SSO provider")
    })?;
    Ok(Json(serde_json::json!({ "removed": removed })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signin_cookie_is_scoped_to_the_base_path() {
        let cookie = set_cookie("/webmail", "nonce", "verifier", true, 600);
        assert!(cookie.starts_with("rav_oidc_signin=nonce.verifier;"), "{cookie}");
        assert!(cookie.contains("Path=/webmail/api/auth;"), "{cookie}");
        assert!(cookie.contains(" Max-Age=600"), "{cookie}");
        let cookie = set_cookie("", "nonce", "verifier", false, 600);
        assert!(cookie.contains("Path=/api/auth;"), "{cookie}");
        let cleared = clear_cookie("/webmail", false);
        assert!(cleared.contains("Path=/webmail/api/auth;"), "{cleared}");
        assert!(cleared.contains("Max-Age=0"), "{cleared}");
    }
}
