//! Snooze endpoints (see `crate::snooze`).
//!
//! - `GET  /api/snooze`           the user's Snoozed folder and snoozes
//! - `POST /api/snooze`           snooze conversations until a time
//! - `POST /api/snooze/unsnooze`  move snoozed conversations back now

use std::collections::HashSet;
use std::sync::Arc;

use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::db;
use crate::db::snooze::Snooze;
use crate::error::AppError;
use crate::folder_cipher::{FolderCipher, FolderId};
use crate::imap::client::ImapClient;
use crate::realtime::events::EventBus;
use crate::routes::messages::build_creds;
use crate::search::engine::SearchEngine;
use crate::snooze;

#[derive(Deserialize)]
pub struct SnoozeRequest {
    /// The folder the messages are in.
    pub folder_id: FolderId,
    /// One UID per conversation (the list row); the whole conversation in
    /// that folder is snoozed.
    pub uids: Vec<u32>,
    /// When to wake, RFC 3339 (the client sends UTC).
    pub until: String,
}

#[derive(Deserialize)]
pub struct UnsnoozeRequest {
    /// Conversations in the Snoozed folder (list rows).
    #[serde(default)]
    pub uids: Vec<u32>,
    /// Or the Message-IDs a snooze answered with (Undo).
    #[serde(default)]
    pub message_ids: Vec<String>,
}

#[derive(Serialize)]
struct SnoozeItem {
    /// UID in the Snoozed folder, when the cache has the message.
    uid: Option<u32>,
    message_id: String,
    original_folder: String,
    /// RFC 3339, UTC.
    wake_at: String,
}

#[derive(Serialize)]
struct SnoozeListResponse {
    /// The Snoozed folder, once there is one.
    folder: Option<String>,
    items: Vec<SnoozeItem>,
}

fn db_err(e: String) -> AppError {
    AppError::InternalError(format!("Database error: {e}"))
}

/// `GET /api/snooze`
pub async fn list_snoozes(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let (folder, rows) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        Ok((snooze::find_folder(conn), db::snooze::list(conn)?))
    })
    .await
    .map_err(db_err)?;
    let items = rows
        .into_iter()
        .map(|(s, uid)| SnoozeItem {
            uid,
            message_id: s.message_id,
            original_folder: s.original_folder,
            wake_at: snooze::rfc3339(s.wake_at),
        })
        .collect();
    Ok(Json(SnoozeListResponse { folder, items }).into_response())
}

/// `POST /api/snooze` (`snooze::snooze_messages`)
pub async fn snooze_messages(
    Extension(session): Extension<SessionState>,
    services: crate::routes::AppServices,
    Json(body): Json<SnoozeRequest>,
) -> Result<Response, AppError> {
    let wake = snooze::check(&body.until, &body.uids)?;
    let folder = FolderCipher::new(&session.folder_key).decrypt(&body.folder_id)?;
    let done = snooze::snooze_messages(&session, &services, &folder, &body.uids, wake).await?;
    Ok(Json(serde_json::json!({ "folder": done.folder, "message_ids": done.message_ids, "until": done.until })).into_response())
}

/// `POST /api/snooze/unsnooze`
pub async fn unsnooze_messages(
    Extension(session): Extension<SessionState>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(search_engine): Extension<Arc<SearchEngine>>,
    Extension(event_bus): Extension<Arc<EventBus>>,
    Json(body): Json<UnsnoozeRequest>,
) -> Result<Response, AppError> {
    let creds = build_creds(&session);
    let (snoozed_folder, message_ids) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let Some(folder) = snooze::find_folder(conn) else {
            return Ok((None, Vec::new()));
        };
        let mut ids: Vec<String> = body.message_ids;
        let mut from_rows: Vec<(String, String)> = Vec::new();
        for uid in body.uids {
            for m in db::snooze::conversation(conn, &folder, uid)? {
                if let Some(mid) = m.message_id {
                    from_rows.push((mid, m.subject));
                }
            }
        }
        // A message put in the Snoozed folder by hand has no snooze: it goes to INBOX.
        let row_ids: Vec<String> = from_rows.iter().map(|(m, _)| m.clone()).collect();
        let known: HashSet<String> = db::snooze::get_many(conn, &folder, &row_ids)?.into_iter().map(|s| s.message_id).collect();
        let group_id = uuid::Uuid::new_v4().to_string();
        let missing: Vec<Snooze> = from_rows
            .iter()
            .filter(|(m, _)| !known.contains(m))
            .map(|(m, subject)| Snooze {
                message_id: m.clone(),
                snoozed_folder: folder.clone(),
                original_folder: "INBOX".to_string(),
                wake_at: 0,
                subject: subject.clone(),
                group_id: group_id.clone(),
            })
            .collect();
        db::snooze::add(conn, &missing, snooze::now())?;
        ids.extend(row_ids);
        ids.sort();
        ids.dedup();
        Ok((Some(folder), ids))
    })
    .await
    .map_err(db_err)?;

    let Some(snoozed_folder) = snoozed_folder else {
        return Ok(Json(serde_json::json!({ "moved": 0 })).into_response());
    };
    let moved = snooze::wake(
        snooze::Ctx {
            user_hash: &session.user_hash,
            creds: &creds,
            imap_client: imap_client.as_ref(),
            db_pool_manager: &db_pool_manager,
            event_bus: &event_bus,
            search_engine: &search_engine,
        },
        snooze::Wake::Now { snoozed_folder, message_ids },
    )
    .await;
    Ok(Json(serde_json::json!({ "moved": moved })).into_response())
}


/// This module's routes (`routes::registry`): signed in, with CSRF.
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::{Demo, Routes};
    use axum::http::Method;
    use axum::routing::{get, post};

    Routes::new()
        .route("/snooze", get(list_snoozes).post(snooze_messages))
        .demo(Method::POST, Demo::Write)
        .route("/snooze/unsnooze", post(unsnooze_messages))
        .demo(Method::POST, Demo::Write)
        .authed()
}
