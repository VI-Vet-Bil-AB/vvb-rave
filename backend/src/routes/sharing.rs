//! Sharing across kinds (#194, `crate::sharing`), below `/api/sharing`:
//!
//! - `GET /people?q=&limit=` → `{people: [{login, seen_in: [calendar |
//!   files | mailbox]}]}`: who to suggest in a share dialog, only people the
//!   user already shares with (never a list of the server's users).
//!
//! Signed in, with CSRF; never for an MCP agent (403) and hidden in the demo
//! (as the share routes are).

use axum::extract::Query;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;

use super::AppServices;
use crate::auth::session::SessionState;
use crate::db;
use crate::error::AppError;
use crate::sharing::{self, SharingDbError};

fn db_err(e: SharingDbError) -> AppError {
    AppError::InternalError(e.to_string())
}

/// Agents see their user's own data only, not who they share with.
fn not_for_agents() -> Result<(), AppError> {
    if db::pool::in_agent_task() {
        return Err(AppError::Status { status: StatusCode::FORBIDDEN, code: "SHARING_NOT_FOR_AGENTS", message: "Not available to agents".to_string() });
    }
    Ok(())
}

#[derive(Debug, Default, Deserialize)]
pub struct PeopleQuery {
    #[serde(default)]
    pub q: String,
    #[serde(default)]
    pub limit: Option<usize>,
}

/// `GET /api/sharing/people`: people the user already shares with.
pub async fn people(Extension(session): Extension<SessionState>, services: AppServices, Query(query): Query<PeopleQuery>) -> Result<Response, AppError> {
    not_for_agents()?;
    if query.q.len() > 320 {
        return Ok(Json(serde_json::json!({ "people": [] })).into_response());
    }
    let (me, login, limit) = (session.user_hash.clone(), session.email.clone(), query.limit.unwrap_or(20));
    let people = db::server::with_server_db_as(&services.server_db, move |c| sharing::people::people(c, &me, &login, &query.q, limit)).await.map_err(db_err)?;
    Ok(Json(serde_json::json!({ "people": people })).into_response())
}

/// This module's routes (`routes::registry`).
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::Routes;
    use axum::routing::get;

    Routes::new()
        // Other users' logins: never in the demo.
        .route("/sharing/people", get(people))
        .demo_hidden()
        .authed()
}
