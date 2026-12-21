use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::search::mail::{self, SearchParams};

// A date as the search syntax takes it, for the Files routes' filters.
pub(crate) use crate::search::mail::parse_date_start;

/// `POST /api/search` (`search::mail::search`)
pub async fn search_messages(
    Extension(session): Extension<SessionState>,
    services: crate::routes::AppServices,
    Json(params): Json<SearchParams>,
) -> Result<Response, AppError> {
    Ok(Json(mail::search(&session, &services, params).await?).into_response())
}

/// This module's routes (`routes::registry`): signed in, with CSRF.
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::{Demo, Routes};
    use axum::http::Method;
    use axum::routing::post;

    Routes::new()
        .route("/search", post(search_messages))
        .demo(Method::POST, Demo::Search)
        .authed()
}
