use std::sync::Arc;

use axum::extract::Path as AxumPath;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex as AsyncMutex;

use crate::auth::session::SessionState;
use crate::db;
use crate::error::AppError;

use super::AppServices;

/// Serializes concurrent save/delete requests for the same draft UUID.
///
/// Without this, two overlapping saves (autosave timer racing a manual
/// save, or a retried request) both read the same stale `imap_uid` from
/// `draft_staging`, both independently expunge+append against IMAP, and
/// whichever response writes `draft_staging` last "wins" — the other
/// request's freshly-appended IMAP message is orphaned forever (nothing
/// ever points at it to clean it up). Locking per `(user_hash, uuid)`
/// makes the whole expunge-append-upsert sequence atomic with respect to
/// itself.
#[derive(Default)]
pub struct DraftLocks {
    locks: DashMap<String, Arc<AsyncMutex<()>>>,
}

impl DraftLocks {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn with_lock<F, Fut, T>(&self, user_hash: &str, uuid: &str, f: F) -> T
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = T>,
    {
        let key = format!("{user_hash}:{uuid}");
        let mutex = self
            .locks
            .entry(key.clone())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone();

        let result = {
            let _guard = mutex.lock().await;
            f().await
        };

        // Best-effort cleanup so the map doesn't grow forever: only remove
        // the entry if nobody else has claimed a reference to it in the
        // meantime (e.g. a request that's queued up behind us).
        drop(mutex);
        self.locks.remove_if(&key, |_, v| Arc::strong_count(v) <= 1);

        result
    }
}

// ---------------------------------------------------------------------------
// Request / Response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct SaveDraftRequest {
    #[serde(default)]
    pub to: String,
    #[serde(default)]
    pub cc: String,
    #[serde(default)]
    pub bcc: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub text_body: String,
    pub html_body: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Option<String>,
    /// The identity the draft is from (its From header); absent: the login.
    /// Kept in the draft so whoever opens it later (the web, or an AI agent's
    /// `send_draft`, see `crate::mcp`) sends it from the same address.
    #[serde(default)]
    pub from_identity_id: Option<i64>,
    /// OpenPGP picked in compose ("sign" or "encrypt", with " inline" for
    /// inline PGP), kept in the draft as [`crate::drafts::DRAFT_PGP_HEADER`] so reopening it
    /// keeps the choice. Anything else is not kept.
    #[serde(default)]
    pub pgp: Option<String>,
}

#[derive(Debug, Serialize)]
struct SaveDraftResponse {
    status: String,
    /// UID of the saved copy in the Drafts folder (None if the append failed).
    #[serde(skip_serializing_if = "Option::is_none")]
    uid: Option<u32>,
}

#[derive(Debug, Serialize)]
struct DeleteResponse {
    status: String,
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// Request body for `POST /api/drafts/reply-for`.
#[derive(Debug, Deserialize)]
pub struct ReplyForRequest {
    pub message_id: String,
}

/// `POST /api/drafts/reply-for` — Return the staging row for a reply draft
/// that targets the given Message-ID, if one exists.
pub async fn get_reply_draft_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<ReplyForRequest>,
) -> Result<Response, AppError> {
    let found = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let staging = db::drafts::find_by_reply_message_id(conn, &body.message_id)?;
        let Some(staging) = staging else {
            return Ok(None);
        };
        let draft_folder_name = db::folders::find_folder_by_attribute(conn, "\\Drafts")
            .ok()
            .flatten()
            .unwrap_or_else(|| "Drafts".to_string());
        Ok(Some((staging, draft_folder_name)))
    })
    .await
    .map_err(AppError::InternalError)?;

    match found {
        None => Ok(axum::http::StatusCode::NOT_FOUND.into_response()),
        Some((staging, draft_folder_name)) => {
            let cipher = crate::folder_cipher::FolderCipher::new(&session.folder_key);
            Ok(Json(serde_json::json!({
                "uuid": staging.uuid,
                "imap_uid": staging.imap_uid,
                "draft_folder_id": cipher.encrypt(&draft_folder_name),
            }))
            .into_response())
        }
    }
}

/// `POST /api/drafts/{uuid}` — Save draft body to IMAP, replacing the previous
/// copy (`crate::drafts::save`).
pub async fn save_draft_handler(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    AxumPath(uuid): AxumPath<String>,
    Json(req): Json<SaveDraftRequest>,
) -> Result<Response, AppError> {
    let saved = crate::drafts::save(&session, &services, &uuid, req).await?;
    Ok(Json(SaveDraftResponse { status: "saved".to_string(), uid: saved.uid }).into_response())
}

/// `DELETE /api/drafts/{uuid}` — Discard a draft: expunge from IMAP and delete
/// staging (`crate::drafts::delete`).
pub async fn delete_draft_handler(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    AxumPath(uuid): AxumPath<String>,
) -> Result<Response, AppError> {
    crate::drafts::delete(&session, &services, &uuid).await?;
    Ok(Json(DeleteResponse { status: "deleted".to_string() }).into_response())
}


/// This module's routes (`routes::registry`): signed in, with CSRF.
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::{Demo, Routes};
    use axum::http::Method;
    use axum::routing::{post, delete};

    Routes::new()
        .route("/drafts/reply-for", post(get_reply_draft_handler))
        .demo(Method::POST, Demo::Write)
        .route("/drafts/{uuid}", post(save_draft_handler))
        .demo(Method::POST, Demo::Draft)
        .route("/drafts/{uuid}", delete(delete_draft_handler))
        .demo(Method::DELETE, Demo::Write)
        .authed()
}
