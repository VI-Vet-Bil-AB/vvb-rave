//! Files put on a draft: written under the draft's attachment directory
//! ([`super::paths`]) and listed in `draft_attachments`.

use serde::Serialize;

use crate::config::AppConfig;
use crate::db;
use crate::error::AppError;

use super::paths as draft_paths;

/// Maximum attachment file size: 25 MB.
pub const MAX_ATTACHMENT_SIZE: usize = 25 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct UploadResponse {
    id: String,
    filename: String,
    content_type: String,
    size: i64,
}

/// A file to put on a draft.
pub struct NewDraftFile {
    pub filename: String,
    pub content_type: String,
    pub data: Vec<u8>,
}

/// Put files on a draft as an upload does: each written under the draft's
/// attachment directory with a fresh id as its name (never the file's own
/// name) and listed in `draft_attachments`, where Send and the compose window
/// find them. Here for the web's uploads (`routes::attachments`) and AI agents'
/// drafts (`crate::mcp`).
pub async fn stage_files(
    config: &AppConfig,
    db_pool_manager: &db::pool::DbPoolManager,
    user_hash: &str,
    draft_uuid: uuid::Uuid,
    files: Vec<NewDraftFile>,
) -> Result<Vec<UploadResponse>, AppError> {
    let att_dir = draft_paths::attachment_dir(&config.data_dir, user_hash, draft_uuid)?;
    tokio::fs::create_dir_all(&att_dir)
        .await
        .map_err(|e| AppError::InternalError(format!("Failed to create attachment dir: {e}")))?;

    let mut saved = Vec::new();
    for f in files {
        let att_id = uuid::Uuid::new_v4().to_string();
        let file_path = att_dir.join(&att_id);

        tokio::fs::write(&file_path, &f.data)
            .await
            .map_err(|e| AppError::InternalError(format!("Failed to write attachment: {e}")))?;

        let size = f.data.len() as i64;

        saved.push((att_id, f.filename, f.content_type, size, file_path.to_str().unwrap_or("").to_string()));
    }

    let draft_id = draft_uuid.to_string();
    db::pool::with_user_db(db_pool_manager, user_hash, {
        let saved = saved.clone();
        move |conn| {
            for (att_id, filename, content_type, size, file_path) in &saved {
                db::drafts::add_draft_attachment(
                    conn, att_id, &draft_id, filename, content_type, *size, file_path,
                )?;
            }
            Ok(())
        }
    })
    .await
    .map_err(AppError::InternalError)?;

    Ok(saved
        .into_iter()
        .map(|(id, filename, content_type, size, _)| UploadResponse { id, filename, content_type, size })
        .collect())
}
