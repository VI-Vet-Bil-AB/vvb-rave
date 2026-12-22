//! Meeting invitations in a message: `GET /api/messages/{folder}/{uid}/invite`
//! shows the event and your answer, `POST` sends your answer to the organizer
//! (`crate::messages::invite`).

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::folder_cipher::FolderId;
use crate::messages::invite::{self, MailGate, ReplyBody};
use crate::routes::AppServices;

pub async fn get_invite(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path((folder_id, uid)): Path<(FolderId, u32)>,
) -> Result<Response, AppError> {
    Ok(Json(invite::show(&services, &session, &folder_id, uid).await?).into_response())
}

pub async fn reply_invite(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    gate: Option<Extension<MailGate>>,
    Path((folder_id, uid)): Path<(FolderId, u32)>,
    Json(body): Json<ReplyBody>,
) -> Result<Response, AppError> {
    let gate = gate.map(|Extension(gate)| gate);
    Ok(Json(invite::reply(&services, &session, gate.as_ref(), &folder_id, uid, body).await?).into_response())
}
