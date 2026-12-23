//! *Make scans searchable* (Settings → Files, off by default): when the
//! Files search has read the text of a scan or a photo of a document (an
//! image, or a PDF of scanned pages without a text layer) with the built-in
//! OCR, the file gets a new version: a PDF that shows the pages as they
//! were with the text on top, invisible (`crate::ocr::searchable`), so it
//! can be searched and copied from in any PDF reader, and the bookkeeper
//! downloads one PDF.
//!
//! - **The original stays** as the version before, pinned (kept whatever
//!   its age, as a pinned version is). A picture becomes a PDF:
//!   `receipt.jpg` is renamed `receipt.pdf` (`receipt (2).pdf` when that
//!   name is taken); its earlier name is the new version's note. Making
//!   that version current again (restore) brings the old type and
//!   extension back with it ([`name_for_version`]); so does downloading it.
//! - **Once per file**: the version is marked `created_by`
//!   [`CREATED_BY`]; a file with such a version is never made searchable
//!   again (a restored original stays as the user chose), and the PDF has
//!   text, so the OCR has nothing more to make of it anyway. A failure
//!   (busy, out of time, no text, a signed or encrypted PDF, a PDF with
//!   text) leaves the file as it is; it is not tried again.
//! - **What is made**: the files whose text is read after the switch is on
//!   (new files and new versions); files read before are not converted.
//!   Only text of [`MIN_LETTERS`] letters or more counts as a document (a
//!   holiday photo with a sign in it stays a photo).
//! - **Quota**: the PDF counts against the quota like any version; when it
//!   does not fit, nothing is made and the original stays.
//! - **Existing files** (read before the switch was on, or any time):
//!   *Make searchable* on a file, a selection or a folder runs the same
//!   steps as a background job (`super::searchable_job`), switch or not.
//! - **What a look found** ([`Look`]): when the worker says a content is
//!   not one to make (a PDF with text, signed or encrypted, no text found),
//!   or its quick look (`--probe`) says it is a scan, that is kept per
//!   content, so *Make searchable* is offered only where it does something.
//! - No table or column of its own (no migration): the switch and the looks
//!   are `user_meta` keys, the marks are the versions' `created_by` and
//!   `note`.

use std::sync::{Arc, OnceLock};

use rusqlite::{Connection, OptionalExtension, params};

use super::db::{self as fdb, FileRow, FilesError, NewContent, VersionRow};
use super::ingest::{Ingest, IngestError};
use super::store::{StageError, Store};
use crate::config::AppConfig;
use crate::db;
use crate::realtime::events::{EventBus, MailEvent};

/// The `created_by` of a version made searchable.
pub const CREATED_BY: &str = "searchable-pdf";
/// `user_meta` key of the switch (`1` on; off when missing).
const SETTING_KEY: &str = "files_searchable_pdf";
/// Letters the OCR must have read for a picture to count as a document.
pub const MIN_LETTERS: usize = crate::ocr::order::MIN_RESULT_LETTERS;

/// `user_meta` key prefix of what a look at a content found
/// (`files_searchable_look:<sha256>` → [`Look::as_str`]).
const LOOK_KEY: &str = "files_searchable_look:";

/// What a look at a content (its bytes) found, kept so it is not looked at
/// again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// A PDF of scanned pages only (the worker's quick look).
    Scan,
    /// A PDF with a text layer of its own.
    Text,
    /// Signed, encrypted, damaged, no scanned pages, or no text found.
    NotReadable,
    /// More pages than the OCR reads, or the PDF would be too large.
    TooLarge,
}

impl Look {
    pub fn as_str(self) -> &'static str {
        match self {
            Look::Scan => "scan",
            Look::Text => "text",
            Look::NotReadable => "unreadable",
            Look::TooLarge => "too_large",
        }
    }

    pub fn parse(s: &str) -> Option<Look> {
        Some(match s {
            "scan" => Look::Scan,
            "text" => Look::Text,
            "unreadable" => Look::NotReadable,
            "too_large" => Look::TooLarge,
            _ => return None,
        })
    }

    /// What the worker's reason for making nothing (`EXIT_SKIP`, its last
    /// line on stderr) says about the content.
    pub fn of_skip(why: &str) -> Look {
        let why = why.lines().last().unwrap_or("").trim();
        if why == "HasText" {
            Look::Text
        } else if why == "TooManyPages" || why.starts_with("the PDF is over") {
            Look::TooLarge
        } else {
            Look::NotReadable
        }
    }
}

/// Keep what a look at the content `sha` found.
pub fn set_look(c: &Connection, sha: &str, look: Look) -> rusqlite::Result<()> {
    c.execute("INSERT OR REPLACE INTO user_meta (key, value) VALUES (?1 || ?2, ?3)", params![LOOK_KEY, sha, look.as_str()])?;
    Ok(())
}

/// What a look at the content `sha` found, if it was looked at.
pub fn look(c: &Connection, sha: &str) -> rusqlite::Result<Option<Look>> {
    let v: Option<String> = c.query_row("SELECT value FROM user_meta WHERE key = ?1 || ?2", params![LOOK_KEY, sha], |r| r.get(0)).optional()?;
    Ok(v.as_deref().and_then(Look::parse))
}

/// Forget the look at the content `sha` (its text is read again).
pub fn forget_look(c: &Connection, sha: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM user_meta WHERE key = ?1 || ?2", params![LOOK_KEY, sha])?;
    Ok(())
}

/// Forget the looks at contents no longer stored.
pub fn forget_gone_looks(c: &Connection) -> rusqlite::Result<usize> {
    c.execute(
        "DELETE FROM user_meta WHERE substr(key, 1, length(?1)) = ?1 AND substr(key, length(?1) + 1) NOT IN (SELECT sha256 FROM file_blobs)",
        [LOOK_KEY],
    )
}

/// Whether the user turned *Make scans searchable* on.
pub fn enabled(c: &Connection) -> rusqlite::Result<bool> {
    let v: Option<String> = c.query_row("SELECT value FROM user_meta WHERE key = ?1", [SETTING_KEY], |r| r.get(0)).optional()?;
    Ok(v.as_deref() == Some("1"))
}

pub fn set_enabled(c: &Connection, on: bool) -> rusqlite::Result<()> {
    if on {
        c.execute("INSERT OR REPLACE INTO user_meta (key, value) VALUES (?1, '1')", [SETTING_KEY])?;
    } else {
        c.execute("DELETE FROM user_meta WHERE key = ?1", [SETTING_KEY])?;
    }
    Ok(())
}

/// A live file whose current version has the bytes read, never made
/// searchable: its id, name and current version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub id: i64,
    pub name: String,
    pub version: i64,
}

pub fn candidates(c: &Connection, sha: &str) -> rusqlite::Result<Vec<Candidate>> {
    let mut st = c.prepare(
        "SELECT f.id, f.name, v.id FROM files f JOIN file_versions v ON v.id = f.current_version_id
         WHERE v.sha256 = ?1 AND f.kind = 'file' AND f.trashed_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM file_versions s WHERE s.file_id = f.id AND s.created_by = ?2)
         ORDER BY f.id",
    )?;
    st.query_map(params![sha, CREATED_BY], |r| Ok(Candidate { id: r.get(0)?, name: r.get(1)?, version: r.get(2)? }))?.collect()
}

fn ext_of(name: &str) -> &str {
    name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map_or("", |(_, e)| e)
}

/// `name` with the extension `ext` in place of its own (none: without one).
pub fn with_ext(name: &str, ext: &str) -> String {
    let stem = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map_or(name, |(stem, _)| stem);
    if ext.is_empty() { stem.to_string() } else { format!("{stem}.{ext}") }
}

/// Record the searchable PDF (`content`, `created_by` [`CREATED_BY`]) as
/// the new version of file `cand`, if its current version is still the one
/// read: the original pinned, a picture renamed to `.pdf`. Returns the
/// file, `None` when it changed meanwhile (or was made searchable).
pub fn record(c: &Connection, cand: &Candidate, sha: &str, size: u64, quota: Option<u64>, now: i64) -> fdb::R<Option<FileRow>> {
    fdb::tx(c, |c| {
        let f = match fdb::get_live(c, cand.id) {
            Ok(f) => f,
            Err(FilesError::NotFound | FilesError::Trashed) => return Ok(None),
            Err(e) => return Err(e),
        };
        let made: bool = c.query_row("SELECT EXISTS (SELECT 1 FROM file_versions WHERE file_id = ?1 AND created_by = ?2)", params![f.id, CREATED_BY], |r| r.get(0))?;
        if f.current_version_id != Some(cand.version) || made {
            return Ok(None);
        }
        let content = NewContent {
            sha256: sha.to_string(),
            size,
            mime: "application/pdf".into(),
            created_by: CREATED_BY.into(),
            note: Some(f.name.clone()),
            source: String::new(),
        };
        fdb::add_version(c, f.id, &content, Some(cand.version), false, quota, now)?;
        fdb::pin_version(c, f.id, cand.version, true)?;
        if !ext_of(&f.name).eq_ignore_ascii_case("pdf") {
            let name = fdb::free_name(c, f.parent_id, &with_ext(&f.name, "pdf"))?;
            fdb::rename_move(c, f.id, Some(&name), None, now)?;
        }
        Ok(Some(fdb::get(c, f.id)?))
    })
}

/// The name file `f` should have with version `v`'s bytes, when that
/// differs from its name now: only for a file made searchable, where the
/// PDF (and versions with its bytes) end in `.pdf` and the versions from
/// before (and those with their bytes, a restore) in the original's
/// extension. `None`: the name as it is.
pub fn name_for_version(c: &Connection, f: &FileRow, v: &VersionRow) -> fdb::R<Option<String>> {
    let made: Option<(i64, String, Option<String>)> = c
        .query_row(
            "SELECT id, sha256, note FROM file_versions WHERE file_id = ?1 AND created_by = ?2 ORDER BY id LIMIT 1",
            params![f.id, CREATED_BY],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((made_id, made_sha, original)) = made else { return Ok(None) };
    let ext = if v.sha256 == made_sha {
        "pdf".to_string()
    } else {
        let before: bool = c.query_row(
            "SELECT EXISTS (SELECT 1 FROM file_versions WHERE file_id = ?1 AND id < ?2 AND sha256 = ?3)",
            params![f.id, made_id, v.sha256],
            |r| r.get(0),
        )?;
        match (before, original) {
            (true, Some(original)) => ext_of(&original).to_string(),
            _ => return Ok(None),
        }
    };
    if ext_of(&f.name).eq_ignore_ascii_case(&ext) {
        return Ok(None);
    }
    Ok(Some(with_ext(&f.name, &ext)))
}

/// `f` as version `v` of it is named and typed (a download of an older
/// version of a file made searchable).
pub fn as_version(c: &Connection, mut f: FileRow, v: &VersionRow) -> fdb::R<FileRow> {
    if let Some(name) = name_for_version(c, &f, v)? {
        f.mime = super::kinds::mime_for(&name, None);
        f.name = name;
    }
    Ok(f)
}

/// A user's room for a searchable PDF.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// The Files quota in bytes (`None`: none).
    pub quota: Option<u64>,
    /// The largest file (`FILES_MAX_UPLOAD_MB`).
    pub max: u64,
}

/// The largest searchable PDF made of an original of `len` bytes: never
/// much larger than it (a picture's own JPEG goes in as it is; a fax TIFF
/// grows some as 1-bit Flate), and no larger than a file may be (`max`).
pub fn max_pdf(len: usize, max: u64) -> usize {
    len.saturating_mul(3).saturating_add(2 << 20).min(usize::try_from(max).unwrap_or(usize::MAX))
}

/// How long a searchable PDF waits for one of the user's upload slots
/// (`store::MAX_UPLOADS`), and how often it asks.
#[cfg(not(test))]
const SLOT_WAIT: std::time::Duration = std::time::Duration::from_secs(60);
#[cfg(test)]
const SLOT_WAIT: std::time::Duration = std::time::Duration::from_secs(1);
const SLOT_POLL: std::time::Duration = std::time::Duration::from_millis(250);

/// What one try did.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Files given the PDF as their new version.
    Made(usize),
    /// Not for this file (the switch off, not a picture or PDF, too little
    /// text, no file to give it, nothing to make).
    Skipped(String),
    /// The PDF did not fit the quota: the original stays.
    QuotaFull,
    Failed(String),
}

/// Makes searchable PDFs for the Files search's reader: the services a
/// version needs.
pub struct Maker {
    pub config: Arc<AppConfig>,
    pub pools: Arc<db::pool::DbPoolManager>,
    pub server_db: Arc<db::server::ServerDb>,
    pub events: Arc<EventBus>,
}

static GLOBAL: OnceLock<Arc<Maker>> = OnceLock::new();

/// Set up the maker (with Files on).
pub fn init(maker: Maker) {
    if maker.config.files_enabled {
        let _ = GLOBAL.set(Arc::new(maker));
    }
}

pub fn global() -> Option<&'static Arc<Maker>> {
    GLOBAL.get()
}

/// A file the text reader has just read.
pub struct Read<'a> {
    pub user: &'a str,
    /// Its bytes' SHA-256.
    pub sha: &'a str,
    pub content_type: &'a str,
    pub data: &'a [u8],
    /// The text read from it.
    pub text: &'a str,
}

impl Maker {
    /// The text of `data` (the bytes `sha` of the user's files, of type
    /// `content_type`) was read as `text`: make the searchable PDF, when the
    /// user wants it and the file is a scan or photo of a document.
    pub async fn after_read(&self, store: &Store, read: Read<'_>, ocr: &crate::ocr::Ocr) -> Outcome {
        let Read { user, sha, content_type, data, text } = read;
        if crate::ocr::kind_of(content_type).is_none() {
            return Outcome::Skipped("not a picture or PDF".into());
        }
        if crate::ocr::order::letters(text) < MIN_LETTERS {
            return Outcome::Skipped("too little text".into());
        }
        let sha_q = sha.to_string();
        let todo = db::pool::with_user_db(&self.pools, user, move |c| {
            if !enabled(c).map_err(|e| e.to_string())? {
                return Ok(Vec::new());
            }
            candidates(c, &sha_q).map_err(|e| e.to_string())
        })
        .await;
        match todo {
            Ok(t) if t.is_empty() => return Outcome::Skipped("off, or no file to make searchable".into()),
            Ok(_) => {}
            Err(e) => return Outcome::Failed(e),
        }

        let limits = match self.limits(user).await {
            Ok(l) => l,
            Err(e) => return Outcome::Failed(e),
        };
        let deadline = std::time::Instant::now() + ocr.timeout;
        let pdf = match ocr.make_searchable(data, content_type, max_pdf(data.len(), limits.max), Some(deadline), Some(text)).await {
            Ok(Ok(pdf)) => pdf,
            Ok(Err(why)) => {
                // Not offered again (*Make searchable* on the file).
                self.remember(user, sha, Look::of_skip(&why)).await;
                return Outcome::Skipped(why);
            }
            Err(e) => return Outcome::Failed(e.to_string()),
        };
        self.store_pdf(user, store, sha, pdf, limits, None).await
    }

    /// The user's quota and the largest file.
    pub async fn limits(&self, user: &str) -> Result<Limits, String> {
        let hash = user.to_string();
        let quota_mb = db::server::with_server_db(&self.server_db, move |c| db::server::files_quota_for_hash(c, &hash))
            .await
            .map_err(|e| format!("the quota: {e}"))?;
        Ok(Limits { quota: super::quota_bytes(&self.config, quota_mb), max: super::max_upload_bytes(&self.config) })
    }

    /// Keep what a look at the user's content `sha` found (a failure to is
    /// only logged: it is looked at again).
    pub async fn remember(&self, user: &str, sha: &str, found: Look) {
        let sha = sha.to_string();
        if let Err(e) = db::pool::with_user_db(&self.pools, user, move |c| set_look(c, &sha, found).map_err(|e| e.to_string())).await {
            tracing::debug!(error = %e, "Files: could not keep what a look at a file found");
        }
    }

    /// Put `pdf` in the store and record it on the files with bytes `sha`
    /// (only on file `only`, when given).
    pub async fn store_pdf(&self, user: &str, store: &Store, sha: &str, pdf: Vec<u8>, limits: Limits, only: Option<i64>) -> Outcome {
        let Limits { quota, max } = limits;
        // The user's upload slots all taken (a big upload): wait a while for
        // one rather than throw the OCR's work away.
        let until = std::time::Instant::now() + SLOT_WAIT;
        let mut ingest = loop {
            if let Some(ingest) = Ingest::begin(Arc::clone(&self.pools), user, store.clone(), quota, max) {
                break ingest;
            }
            if std::time::Instant::now() >= until {
                return Outcome::Failed("the user's uploads are busy".into());
            }
            tokio::time::sleep(SLOT_POLL).await;
        };
        let new_sha = crate::files::filter_save::sha256_hex(&pdf);
        let staged = match ingest.stage_bytes::<FilesError>(pdf).await {
            Ok(s) => s,
            Err(IngestError::Stage(StageError::OverQuota)) => return Outcome::QuotaFull,
            Err(e) => return Outcome::Failed(format!("{e:?}")),
        };
        let size = staged.size;
        let (sha, now) = (sha.to_string(), super::now());
        let written = ingest
            .commit(staged, move |c| {
                let mut made = Vec::new();
                for cand in candidates(c, &sha)?.into_iter().filter(|cand| only.is_none_or(|id| cand.id == id)) {
                    if let Some(f) = record(c, &cand, &new_sha, size, quota, now)? {
                        made.push(f);
                    }
                }
                Ok::<_, FilesError>(made)
            })
            .await;
        match written {
            Ok(made) if made.is_empty() => Outcome::Skipped("the file changed meanwhile".into()),
            Ok(made) => {
                let mut folders: Vec<i64> = made.iter().map(|f| f.parent_id.unwrap_or(0)).collect();
                folders.sort_unstable();
                folders.dedup();
                let ids = made.iter().map(|f| f.id).collect();
                self.events.publish(user, MailEvent::FilesChanged { folders, ids }).await;
                super::text::changed(user);
                Outcome::Made(made.len())
            }
            Err(IngestError::Refused(FilesError::OverQuota)) => Outcome::QuotaFull,
            Err(e) => Outcome::Failed(format!("{e:?}")),
        }
    }
}

#[cfg(test)]
#[path = "searchable_tests.rs"]
mod tests;
