//! `GET .../video.mp4`: a video the browser cannot play (HEVC, 10-bit, HDR
//! from phones) as an MP4 it can, converted when first viewed
//! ([`crate::video_transcode`], capability `video_transcode`), for the web
//! app's player once the original failed in it:
//!
//! - `/api/chat/rooms/{id}/media/{event_id}/video.mp4` (a chat video)
//! - `/api/files/{id}/video.mp4[?version=]` (a video in Files)
//! - `/api/messages/{folder}/{uid}/attachments/{attachment_id}/video.mp4`
//!
//! The user's own files only, by the same checks as their content. While the
//! conversion runs the answer is the MP4 as it is made (200, no length, no
//! ranges, `no-store`); once it is done, the finished file with ranges.
//! 404 `VIDEO_TRANSCODE_UNAVAILABLE` where this server cannot convert, 415
//! `PREVIEW_UNSUPPORTED_TYPE` for what is not a video, 422
//! `PREVIEW_UNREADABLE` for a video ffmpeg does not read, 413
//! `PREVIEW_TOO_LARGE` for one over four hours, 502 `PREVIEW_FAILED` else;
//! a conversion that fails part way ends its answer in an error.

use std::sync::Arc;

use axum::Extension;
use axum::body::Body;
use axum::extract::{Path, Query, Request};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};

use super::AppServices;
use super::messages::office_preview::{pdf_stem, status};
use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::error::AppError;
use crate::folder_cipher::FolderId;
use crate::imap::client::ImapClient;
use crate::video_transcode::{self, Input, Output, TranscodeError};

fn unavailable() -> AppError {
    status(StatusCode::NOT_FOUND, "VIDEO_TRANSCODE_UNAVAILABLE", "This server does not convert videos")
}

fn not_a_video() -> AppError {
    status(StatusCode::UNSUPPORTED_MEDIA_TYPE, "PREVIEW_UNSUPPORTED_TYPE", "Not a video")
}

/// The video `input` (content hash `key`) of the session's user, converted
/// for the browser, named `stem.mp4`.
pub(crate) async fn respond(config: &AppConfig, user_hash: &str, key: &str, input: Input, stem: &str, headers: &HeaderMap) -> Result<Response, AppError> {
    let t = video_transcode::global().ok_or_else(unavailable)?;
    let out = t.open(std::path::Path::new(&config.data_dir), user_hash, key, input).await.map_err(|e| match e {
        TranscodeError::Unreadable => status(StatusCode::UNPROCESSABLE_ENTITY, "PREVIEW_UNREADABLE", "The video cannot be read"),
        TranscodeError::TooLong => status(StatusCode::PAYLOAD_TOO_LARGE, "PREVIEW_TOO_LARGE", "The video is too long to convert"),
        TranscodeError::Failed(why) => {
            tracing::warn!(error = %why, "Video conversion could not start");
            status(StatusCode::BAD_GATEWAY, "PREVIEW_FAILED", "The video could not be converted")
        }
    })?;
    let stem = Some(pdf_stem(stem)).filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "video".to_string());
    let mut res = match out {
        Output::Cached(path) => {
            let mut req = Request::builder().method("GET").uri("/");
            if let Some(range) = headers.get(header::RANGE) {
                req = req.header(header::RANGE, range);
            }
            let req = req.body(Body::empty()).map_err(|e| AppError::InternalError(e.to_string()))?;
            let res = tower::ServiceExt::oneshot(tower_http::services::ServeFile::new(&path), req).await.unwrap_or_else(|e| match e {});
            if res.status() == StatusCode::NOT_FOUND {
                // Removed by the size limit just now: converted again next time.
                return Err(status(StatusCode::SERVICE_UNAVAILABLE, "PREVIEW_BUSY", "Try again"));
            }
            let mut res = res.map(Body::new);
            let h = res.headers_mut();
            h.remove(header::LAST_MODIFIED);
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
            res
        }
        Output::Live(body) => {
            let mut res = body.into_response();
            let h = res.headers_mut();
            // Still being made: no length yet, nothing to seek in, never kept.
            h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("none"));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            // nginx passes it on as it comes instead of buffering it.
            h.insert("x-accel-buffering", HeaderValue::from_static("no"));
            res
        }
    };
    let h = res.headers_mut();
    // Only ever the MP4 ffmpeg made.
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("video/mp4"));
    if let Ok(v) = HeaderValue::from_str(&super::messages::inline_image::content_disposition(&format!("{stem}.mp4"))) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    super::untrusted::harden(h);
    Ok(res)
}

/// `GET /api/messages/{folder}/{uid}/attachments/{attachment_id}/video.mp4`.
pub async fn attachment(
    Extension(session): Extension<SessionState>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<crate::db::pool::DbPoolManager>>,
    Extension(config): Extension<Arc<AppConfig>>,
    Path((folder_id, uid, attachment_id)): Path<(FolderId, u32, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    if !video_transcode::available() {
        return Err(unavailable());
    }
    let (index, a) = super::messages::fetch_attachment(&session, &imap_client, &db_pool_manager, &folder_id, uid, &attachment_id).await?;
    if !crate::ocr::video::is_video(&a.content_type, a.filename.as_deref()) {
        return Err(not_a_video());
    }
    let stem = a.filename.as_deref().map(str::to_string).unwrap_or_else(|| format!("attachment_{index}"));
    let key = video_transcode::content_key(&a.data);
    respond(&config, &session.user_hash, &key, Input::Bytes(a.data), &stem, &headers).await
}

/// `GET /api/files/{id}/video.mp4[?version=]`: read from the store where it is.
pub async fn file(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<String>,
    Query(q): Query<super::files::FileContentQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    use crate::files::db as fdb;
    if !video_transcode::available() {
        return Err(unavailable());
    }
    let id = super::files::parse_id(&id)?;
    let (f, v) = super::files::run(&services, &session, move |c| {
        let f = fdb::get(c, id)?;
        let vid = q.version.or(f.current_version_id).ok_or(fdb::FilesError::NotFound)?;
        Ok((f.clone(), fdb::version(c, id, vid)?))
    })
    .await?;
    if f.is_folder() {
        return Err(AppError::NotFound("Not a file".into()));
    }
    if !crate::ocr::video::is_video(&f.mime, Some(&f.name)) {
        return Err(not_a_video());
    }
    let store = super::files::store_for(&services, &session).await?;
    // A blob's name is the SHA-256 of its content: the cache key.
    respond(&services.config, &session.user_hash, &v.sha256, Input::File(store.blob_path(&v.sha256)), &f.name, &headers).await
}

/// `GET /api/chat/rooms/{id}/media/{event_id}/video.mp4`: a video message's
/// file (or a file message that is a video), decrypted as the media route does.
#[cfg(feature = "matrix")]
pub async fn chat(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Path((id, event_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    use super::chat_media::{content_name, fetch_bytes, message_content};
    if !video_transcode::available() {
        return Err(unavailable());
    }
    let found = message_content(&session.user_hash, &id, &event_id).await?;
    let msgtype = found.msgtype.as_deref().ok_or_else(not_a_video)?;
    let name = content_name(&found.content);
    let mime = found.content["info"]["mimetype"].as_str().unwrap_or_default();
    if msgtype != "m.video" && !(msgtype == "m.file" && crate::ocr::video::is_video(mime, Some(&name))) {
        return Err(not_a_video());
    }
    let (data, _) = fetch_bytes(&found.client.client, msgtype, &found.content, false).await?;
    let key = video_transcode::content_key(&data);
    respond(&config, &session.user_hash, &key, Input::Bytes(data), &name, &headers).await
}
