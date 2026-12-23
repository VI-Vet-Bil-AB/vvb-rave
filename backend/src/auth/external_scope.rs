//! What a session of a person outside Rave (`crate::files::external`) may
//! reach: a short allowlist checked in the session middleware
//! (`auth::middleware::guard`) for every route behind it, so a route added
//! later is refused to them unless it is listed here. Everything else gets
//! 403 `EXTERNAL_NOT_ALLOWED`.
//!
//! Routes that do not use the session middleware do not see such a session:
//! the public ones (no session at all), the WebSocket (`realtime::ws`, which
//! leaves external accounts out), WebDAV/CalDAV/MCP (app tokens, which an
//! external account cannot make) and the OIDC link callback
//! (`auth::middleware::session_from_headers`, which refuses them).

use axum::http::Method;

/// The routes (method, path below `/api`, as registered) an external
/// session may use. `HEAD` goes with `GET`.
pub const ALLOWED: &[(&str, &str)] = &[
    // The app shell: who is signed in, and signing out.
    ("GET", "/auth/session"),
    ("POST", "/auth/logout"),
    // Shared with me, read-only.
    ("GET", "/files/shared-with-me"),
    ("GET", "/files/shared-with-me/{share}"),
    ("GET", "/files/shared-with-me/{share}/content"),
    // Inside a share: its allowed tags and marks, setting an allowed tag,
    // what is new, marking files seen (`routes::files_external`).
    ("GET", "/files/shared-with-me/{share}/marks"),
    ("GET", "/files/shared-with-me/{share}/new"),
    ("POST", "/files/shared-with-me/{share}/seen"),
    ("PUT", "/files/shared-with-me/{share}/tags/{tag}"),
    ("DELETE", "/files/shared-with-me/{share}/tags/{tag}"),
    // Inside a share, read-only (`routes::files_guest`): the list with its
    // sorting and document fields, one item's details and text, search, the
    // search's filter choices, a zip of what they pick, and the previews.
    ("GET", "/files/shared-with-me/{share}/items"),
    ("GET", "/files/shared-with-me/{share}/details"),
    ("GET", "/files/shared-with-me/{share}/text"),
    ("GET", "/files/shared-with-me/{share}/payment"),
    ("GET", "/files/shared-with-me/{share}/search"),
    ("GET", "/files/shared-with-me/{share}/filters"),
    ("GET", "/files/shared-with-me/{share}/zip"),
    ("GET", "/files/shared-with-me/{share}/preview.pdf"),
    ("GET", "/files/shared-with-me/{share}/preview.jpg"),
    ("GET", "/files/shared-with-me/{share}/video.mp4"),
    ("GET", "/files/shared-with-me/{share}/thumb"),
    // Their own account: who they are, their password, their sessions.
    ("GET", "/external/me"),
    ("POST", "/external/password"),
    ("GET", "/external/sessions"),
    ("DELETE", "/external/sessions/{id}"),
    ("POST", "/external/sessions/sign-out-others"),
    // Their daily mail about new files, on or off.
    ("GET", "/external/digest"),
    ("PUT", "/external/digest"),
];

/// The public id (`SessionStore::public_id`) of the session of a person
/// outside Rave making the request, set by the session check.
#[derive(Debug, Clone)]
pub struct ExternalSessionId(pub String);

/// Marks a request that came in on the listener of people outside Rave
/// (`FILES_EXTERNAL_BIND`, `routes::external_listener`).
#[derive(Debug, Clone, Copy)]
pub struct ExternalListener;

/// What that listener serves besides [`ALLOWED`]: the routes without a
/// session that their page needs (who is signed in here, signing in, the
/// password link, health). Every other route is absent there.
pub const LISTENER_PUBLIC: &[(&str, &str)] = &[
    ("GET", "/auth/accounts"),
    ("POST", "/auth/external/login"),
    ("POST", "/auth/external/invitation"),
    ("POST", "/auth/external/onboard"),
    // The link in the daily mail that turns it off (a page, then its form).
    ("GET", "/auth/external/digest-off"),
    ("POST", "/auth/external/digest-off"),
    ("GET", "/health"),
];

/// Whether the listener of people outside Rave serves this API route
/// (`matched` as registered, with `/api` and BASE_PATH).
pub fn on_listener(method: &Method, matched: &str) -> bool {
    if !matched.contains("/api/") {
        return false;
    }
    let path = api_path(matched);
    let m = if method == Method::HEAD { "GET" } else { method.as_str() };
    allowed(method, matched) || LISTENER_PUBLIC.iter().any(|(lm, lp)| *lm == m && *lp == path)
}

/// The route path below `/api` (and below BASE_PATH) of a matched path.
pub fn api_path(matched: &str) -> &str {
    match matched.find("/api/") {
        Some(i) => &matched[i + 4..],
        None => matched,
    }
}

/// Whether an external session may use this route (`matched`: the route's
/// path as registered, from `MatchedPath`).
pub fn allowed(method: &Method, matched: &str) -> bool {
    let path = api_path(matched);
    let method = if method == Method::HEAD { "GET" } else { method.as_str() };
    ALLOWED.iter().any(|(m, p)| *m == method && *p == path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_routes_and_methods() {
        assert!(allowed(&Method::GET, "/api/files/shared-with-me"));
        assert!(allowed(&Method::HEAD, "/api/files/shared-with-me/{share}/content"));
        assert!(allowed(&Method::GET, "/rave/api/files/shared-with-me/{share}"), "below BASE_PATH");
        assert!(!allowed(&Method::DELETE, "/api/files/shared-with-me/{share}"));
        assert!(!allowed(&Method::GET, "/api/files"));
        assert!(!allowed(&Method::GET, "/api/files/{id}/content"));
        assert!(!allowed(&Method::GET, "/api/files/{id}/text"), "a file's read text is the owner's");
        assert!(!allowed(&Method::POST, "/api/auth/password"));
        assert!(!allowed(&Method::GET, "/api/files/shared-with-me/extra"));
        assert!(allowed(&Method::GET, "/api/files/shared-with-me/{share}/zip"));
        assert!(!allowed(&Method::POST, "/api/files/shared-with-me/{share}/zip"));
        assert!(!allowed(&Method::GET, "/api/files/{id}/preview.pdf"), "the owner's previews are not theirs");
        assert!(!allowed(&Method::GET, "/api/files/search"), "nor the owner's search");
        assert!(!allowed(&Method::GET, "/api/auth/sessions"), "nor a mailbox's sessions");
    }
}
