//! OIDC SSO provider administration and linking routes: duplicate provider
//! IDs, issuer changes clearing links, deletion, and the base-path cookie.

use super::*;
use axum::http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;

struct Env {
    app: Router,
    server_db: Arc<crate::db::server::ServerDb>,
    session: Vec<(&'static str, String)>,
    _data: TempDir,
    _static: TempDir,
}

async fn env_with(config: fn(&mut AppConfig)) -> Env {
    let static_dir = setup_static_dir();
    let data_dir = TempDir::new().unwrap();
    let data = data_dir.path().to_str().unwrap().to_string();
    let mut cfg = (*test_config_with_imap(static_dir.path().to_str().unwrap(), &data)).clone();
    cfg.user_directory_command = Some("true".into());
    cfg.allow_custom_mail_servers = false;
    cfg.rave_admins = "alice@example.com".into();
    cfg.rave_admin_require_2fa = false;
    config(&mut cfg);
    let config = Arc::new(cfg);
    crate::auth::oidc::init(&config).unwrap();
    provision_user_db(&data, &crate::auth::user_data::hash_email("alice@example.com"));
    let store = test_store();
    let (browser_id, account_id, token) = setup_test_account(&store, "alice@example.com");
    let server_db = Arc::new(crate::db::server::ServerDb::open_in_memory());
    let admin = Arc::new(crate::routes::admin::AdminState::default());
    admin.stamp_ago(&account_id, std::time::Duration::from_secs(1));
    let app = create_router(AppServices {
        config,
        store,
        search_engine: test_search_engine(&data),
        db_pool_manager: test_db_pool_manager(&data),
        server_db: server_db.clone(),
        admin,
        ..test_services("/tmp")
    });
    let session = auth_headers(&browser_id, &account_id, &token);
    Env { app, server_db, session, _data: data_dir, _static: static_dir }
}

async fn env() -> Env {
    env_with(|_| {}).await
}

struct Answer {
    status: StatusCode,
    headers: HeaderMap,
    json: Value,
}

async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    session: &[(&'static str, String)],
    body: Option<Value>,
) -> Answer {
    let mut req = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-requested-with", "XMLHttpRequest");
    if body.is_some() {
        req = req.header("content-type", "application/json");
    }
    for (k, v) in session {
        req = req.header(*k, v);
    }
    let body = body.map(|v| Body::from(v.to_string())).unwrap_or_else(Body::empty);
    let resp = app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    Answer { status, headers, json: serde_json::from_slice(&bytes).unwrap_or(Value::Null) }
}

fn provider_payload(id: &str, name: &str, issuer: &str, secret: &str) -> Value {
    json!({
        "id": id,
        "displayName": name,
        "issuer": issuer,
        "clientId": "client-id",
        "clientSecret": secret,
        "redirectUri": format!("https://mail.example.com/api/auth/oidc/{id}/callback"),
        "scopes": "openid email profile",
        "enabled": true
    })
}

#[tokio::test]
async fn admin_provider_create_rejects_duplicate_without_overwriting_secret() {
    let e = env().await;
    let first = call(
        &e.app,
        "POST",
        "/api/admin/sso/providers",
        &e.session,
        Some(provider_payload("example", "Example", "https://idp.example", "secret")),
    )
    .await;
    assert_eq!(first.status, StatusCode::OK, "{}", first.json);
    assert_eq!(first.json["provider"]["hasSecret"], true);

    let duplicate = call(
        &e.app,
        "POST",
        "/api/admin/sso/providers",
        &e.session,
        Some(provider_payload("example", "Changed", "https://idp2.example", "")),
    )
    .await;
    assert_eq!(duplicate.status, StatusCode::CONFLICT, "{}", duplicate.json);

    let list = call(&e.app, "GET", "/api/admin/sso/providers", &e.session, None).await;
    assert_eq!(list.status, StatusCode::OK);
    let providers = list.json["providers"].as_array().unwrap();
    assert_eq!(providers.len(), 1);
    assert_eq!(providers[0]["displayName"], "Example");
    assert_eq!(providers[0]["issuer"], "https://idp.example");
    assert_eq!(providers[0]["hasSecret"], true, "the existing secret is kept");
}

#[tokio::test]
async fn admin_provider_issuer_change_clears_links_and_delete_removes_provider() {
    let e = env().await;
    let created = call(
        &e.app,
        "POST",
        "/api/admin/sso/providers",
        &e.session,
        Some(provider_payload("example", "Example", "https://idp.example", "secret")),
    )
    .await;
    assert_eq!(created.status, StatusCode::OK, "{}", created.json);

    let link = crate::db::server::OidcLink {
        provider_id: "example".into(),
        issuer: "https://idp.example".into(),
        subject: "alice-sub".into(),
        user_hash: "alice-hash".into(),
        login: "alice@example.com".into(),
        email: "alice@example.com".into(),
        imap_host: "imap.example.com".into(),
        imap_port: 993,
        imap_tls: true,
        smtp_host: "smtp.example.com".into(),
        smtp_port: 587,
        smtp_tls: true,
        refresh_sealed: vec![9, 9, 9],
    };
    crate::db::server::with_server_db(&e.server_db, { let link = link.clone(); move |c| crate::db::server::save_oidc_link(c, &link, 1) })
        .await
        .unwrap();

    let updated = call(
        &e.app,
        "PUT",
        "/api/admin/sso/providers/example",
        &e.session,
        Some(provider_payload("example", "Example", "https://idp2.example", "")),
    )
    .await;
    assert_eq!(updated.status, StatusCode::OK, "{}", updated.json);
    assert_eq!(updated.json["provider"]["issuer"], "https://idp2.example");
    assert_eq!(updated.json["provider"]["hasSecret"], true);
    assert!(
        crate::db::server::with_server_db(&e.server_db, |c| crate::db::server::list_oidc_links_by_provider(c, "example"))
            .await
            .unwrap()
            .is_empty(),
        "links of the old issuer are gone"
    );

    let link = crate::db::server::OidcLink { issuer: "https://idp2.example".into(), ..link };
    crate::db::server::with_server_db(&e.server_db, move |c| crate::db::server::save_oidc_link(c, &link, 2))
        .await
        .unwrap();
    let deleted = call(&e.app, "DELETE", "/api/admin/sso/providers/example", &e.session, None).await;
    assert_eq!(deleted.status, StatusCode::OK, "{}", deleted.json);
    assert_eq!(deleted.json["removed"], true);
    assert!(crate::db::server::with_server_db(&e.server_db, crate::db::server::list_oidc_providers)
        .await
        .unwrap()
        .is_empty());
    assert!(crate::db::server::with_server_db(&e.server_db, |c| crate::db::server::list_oidc_links_by_provider(c, "example"))
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn callback_cookie_is_scoped_to_the_base_path() {
    let e = env_with(|c| c.base_path = Some("/webmail".into())).await;
    let a = call(
        &e.app,
        "GET",
        "/webmail/api/auth/oidc/example/callback?code=x&state=y",
        &[],
        None,
    )
    .await;
    assert_eq!(a.status, StatusCode::SEE_OTHER);
    let cookie = a.headers.get("set-cookie").unwrap().to_str().unwrap();
    assert!(cookie.contains("Path=/webmail/api/auth;"), "{cookie}");
    let location = a.headers.get("location").unwrap().to_str().unwrap();
    assert!(location.starts_with("/webmail/mail?sso=link_failed"), "{location}");
}
