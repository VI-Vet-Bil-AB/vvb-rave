//! The listener of people outside Rave (`FILES_EXTERNAL_BIND`): the same
//! application as the main listener, behind a gate that answers 404 for
//! every route `auth::external_scope` does not list for it (before any of
//! the route's own middleware runs), and for every page and file but their
//! page (`/guest`) and the web app's build files. So only that port need be
//! reachable from outside while the rest of Rave stays internal.
//!
//! Its cookies have names of their own (`ext_` in front, after a `__Host-`
//! or `__Secure-` prefix), and it reads no others, so a browser that reaches
//! both listeners on one host name keeps the two sets apart. Its sessions
//! are [`AuthMethod::ExternalListener`](crate::auth::session::AuthMethod)
//! and the session check takes them only here (and the main listener's only
//! there). Rate limits are its own (the routes' limiters are built again).

use axum::extract::{MatchedPath, Request};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::auth::external_scope;

/// What the listener's cookie names start with (after a `__Host-` or
/// `__Secure-` prefix).
pub const COOKIE_PREFIX: &str = "ext_";

const NAME_PREFIXES: [&str; 2] = ["__Host-", "__Secure-"];

/// The page of people outside Rave, below BASE_PATH.
const PAGE: &str = "/guest";

/// The gate: the listed API routes, their page, and build files.
pub async fn gate(base: String, req: Request, next: Next) -> Response {
    let matched = req.extensions().get::<MatchedPath>().map(|m| m.as_str().to_string()).filter(|m| !m.contains("__private__axum"));
    let path = req.uri().path().to_string();
    let below = path.strip_prefix(base.as_str()).unwrap_or(&path).to_string();
    let read = matches!(*req.method(), Method::GET | Method::HEAD);
    let ok = match matched.as_deref() {
        Some(m) if m.contains("/api/") => external_scope::on_listener(req.method(), m),
        Some(m) => read && matches!(m.strip_prefix(base.as_str()).unwrap_or(m), "/guest" | "/guest/"),
        None if read && (below.is_empty() || below == "/") => {
            return (StatusCode::SEE_OTHER, [(header::LOCATION, format!("{base}{PAGE}"))]).into_response();
        }
        // No route: a file of the web app (never sw.js, whose cache is the
        // main app's), nothing under /api.
        None => read && !below.contains("/api/") && !below.starts_with("/api") && super::is_asset_path(&below) && !below.ends_with("/sw.js"),
    };
    if !ok {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(req).await
}

/// The listener's own cookie names in and out: only its cookies are read
/// (without the prefix, as the routes know them), and each one set gets it.
pub async fn cookies(mut req: Request, next: Next) -> Response {
    let mine: Vec<String> = req
        .headers()
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|c| {
            let c = c.trim();
            let (name, value) = c.split_once('=')?;
            inner_name(name).map(|n| format!("{n}={value}"))
        })
        .collect();
    req.headers_mut().remove(header::COOKIE);
    if !mine.is_empty()
        && let Ok(v) = HeaderValue::from_str(&mine.join("; "))
    {
        req.headers_mut().insert(header::COOKIE, v);
    }
    let mut resp = next.run(req).await;
    let set: Vec<HeaderValue> = resp.headers().get_all(header::SET_COOKIE).iter().cloned().collect();
    resp.headers_mut().remove(header::SET_COOKIE);
    for v in set {
        if let Some(out) = v.to_str().ok().map(outer_cookie).and_then(|c| HeaderValue::from_str(&c).ok()) {
            resp.headers_mut().append(header::SET_COOKIE, out);
        }
    }
    resp
}

/// A cookie name as the browser has it → as the routes know it; `None` for
/// a cookie that is not the listener's.
fn inner_name(name: &str) -> Option<String> {
    for p in NAME_PREFIXES {
        if let Some(rest) = name.strip_prefix(p) {
            return rest.strip_prefix(COOKIE_PREFIX).map(|n| format!("{p}{n}"));
        }
    }
    name.strip_prefix(COOKIE_PREFIX).map(str::to_string)
}

/// A `Set-Cookie` value with the listener's prefix in its name.
fn outer_cookie(c: &str) -> String {
    for p in NAME_PREFIXES {
        if let Some(rest) = c.strip_prefix(p) {
            return format!("{p}{COOKIE_PREFIX}{rest}");
        }
    }
    format!("{COOKIE_PREFIX}{}", c.trim_start())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_names_go_in_and_out_with_the_prefix() {
        assert_eq!(outer_cookie("rav_browser=abc; Path=/; HttpOnly"), "ext_rav_browser=abc; Path=/; HttpOnly");
        assert_eq!(outer_cookie("__Host-rav_x=1; Secure"), "__Host-ext_rav_x=1; Secure");
        assert_eq!(inner_name("ext_rav_browser").as_deref(), Some("rav_browser"));
        assert_eq!(inner_name("__Host-ext_rav_x").as_deref(), Some("__Host-rav_x"));
        assert_eq!(inner_name("rav_browser"), None, "the main listener's cookies are not read");
        assert_eq!(inner_name("__Host-rav_x"), None);
    }

    #[test]
    fn the_listener_lists_their_routes_only() {
        assert!(external_scope::on_listener(&Method::POST, "/api/auth/external/login"));
        assert!(external_scope::on_listener(&Method::GET, "/rave/api/files/shared-with-me"));
        assert!(!external_scope::on_listener(&Method::POST, "/api/auth/login"));
        assert!(!external_scope::on_listener(&Method::GET, "/api/files"));
        assert!(!external_scope::on_listener(&Method::GET, "/guest"));
    }
}
