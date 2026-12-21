//! `POST /api/chat/direct` (feature `matrix`) `{user_id, room, create?}` →
//! `{room, created, joined}`: the one-to-one chat with a person mentioned in
//! `room`, on that room's account, for a click on a mention. With `create:
//! false` only an existing one (`room` null when there is none). How it is
//! found or made, and the errors: [`crate::matrix::chat::direct`].

use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::matrix::chat::direct::{self, DirectBody};

pub async fn direct(Extension(session): Extension<SessionState>, Json(b): Json<DirectBody>) -> Result<Response, AppError> {
    Ok(Json(direct::direct(&session.user_hash, b).await?).into_response())
}

/// This module's routes (`routes::registry`): signed in, with CSRF; slow ones logged (`matrix::timing`).
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::Routes;
    use axum::routing::post;

    Routes::new()
        .route("/chat/direct", post(direct))
        // Slow requests opening a room, with where the time went (#101).
        .layer(axum::middleware::from_fn(crate::matrix::timing::slow_requests))
        .authed()
}
