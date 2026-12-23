//! Reading a file's QR codes for its payment details: the file's bytes go
//! to the OCR worker process (`ocr-worker --kind qr`, `crate::ocr::render`,
//! its limits and its per-user slot), never decoded in the server process.
//! Pictures (JPEG, PNG, TIFF, WebP) and PDFs (their first pages, rendered,
//! so a QR code drawn as vector paths is read too).

use std::sync::Arc;

use crate::config::AppConfig;
use crate::db::pool::DbPoolManager;

/// What a file is to the QR reader: `Some(true)` a PDF, `Some(false)` a
/// picture it reads, `None` neither.
pub fn qr_input(content_type: &str) -> Option<bool> {
    match content_type {
        "application/pdf" => Some(true),
        "image/jpeg" | "image/jpg" | "image/pjpeg" | "image/png" | "image/tiff" | "image/tif" | "image/webp" => Some(false),
        _ => None,
    }
}

/// The texts of the QR codes in file `id` (its current version), none when
/// it is not a PDF or picture, too large, or cannot be read.
pub async fn qr_codes(config: &AppConfig, pools: &Arc<DbPoolManager>, user: &str, id: i64) -> Vec<String> {
    let found = crate::db::pool::with_user_db(pools, user, move |c| {
        let f = crate::files::db::get_live(c, id).map_err(|e| format!("{e:?}"))?;
        let Some(vid) = f.current_version_id.filter(|_| !f.is_folder()) else { return Ok(None) };
        let v = crate::files::db::version(c, id, vid).map_err(|e| format!("{e:?}"))?;
        Ok(Some((crate::search::mime::effective_type(&f.mime, Some(&f.name)), v.sha256, v.size)))
    })
    .await;
    let Ok(Some((ct, sha, size))) = found else { return Vec::new() };
    let Some(pdf) = qr_input(&ct) else { return Vec::new() };
    if size <= 0 || size as u64 > crate::ocr::render::MAX_BYTES {
        return Vec::new();
    }
    let Some(store) = crate::files::store::Store::of(config, user) else { return Vec::new() };
    let data = match tokio::fs::read(store.blob_path(&sha)).await {
        Ok(d) => d,
        Err(e) => {
            tracing::debug!(error = %e, "Files: an invoice's content could not be read for its QR codes");
            return Vec::new();
        }
    };
    let slot = match crate::ocr::render::slot(user).await {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    match crate::ocr::render::qr_codes_in(&slot, &data, pdf).await {
        Ok(codes) => codes,
        Err(e) => {
            tracing::debug!(error = %e, "Files: the QR codes of an invoice could not be read");
            Vec::new()
        }
    }
}

/// Read file `id`'s QR codes and write the payment details they and its
/// `text` give (`super::apply::apply`). The fields set; 0 when it has no
/// payment QR code (what the text gave stays).
pub async fn with_qr_codes(config: &AppConfig, pools: &Arc<DbPoolManager>, user: &str, id: i64, text: &str, lang: &'static str, recreate: bool) -> Result<usize, String> {
    let codes = qr_codes(config, pools, user, id).await;
    let today = chrono::Utc::now().date_naive();
    if !codes.iter().any(|c| super::qr::read(c, today).is_some()) {
        return Ok(0);
    }
    let d = super::read(text, &codes, today);
    let now = chrono::Utc::now().timestamp();
    crate::db::pool::with_user_db(pools, user, move |c| {
        let tx = crate::db::write_tx(c).map_err(|e| e.to_string())?;
        let n = super::apply::apply(&tx, id, &d, lang, recreate, now).map_err(|e| format!("{e:?}"))?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(n)
    })
    .await
}
