//! What happens to a file added to Files once its text is read (or there is
//! none to read): its document date is read from the text, unless one is set,
//! and the user's document rules run on it. Once per file, for files added
//! since the document fields came (`doc_fields_since`, set by migration
//! V158): older files are never changed behind the user's back.
//!
//! Called by the Files text reader (`crate::files::text`) after each
//! reconcile and each content read; the realtime event goes out through
//! the bus given to [`init`].

use std::sync::{Arc, OnceLock};

use rusqlite::Connection;

use super::{date, rules, store};
use crate::db::pool::DbPoolManager;
use crate::realtime::events::{EventBus, MailEvent};
use crate::search::engine::SearchEngine;
use crate::search::files::{FileDoc, PENDING, RETRY};

static EVENTS: OnceLock<Arc<EventBus>> = OnceLock::new();

/// The bus the changes rules make are published on.
pub fn init(events: Arc<EventBus>) {
    let _ = EVENTS.set(events);
}

/// Waiting files read from the database at a time.
const BATCH: usize = 50;

/// What processing a batch changed.
#[derive(Debug, Default, PartialEq)]
pub struct Processed {
    pub files: Vec<i64>,
    /// The folders to refresh (0: the top).
    pub folders: Vec<i64>,
}

/// The sender (name and address) of the message a file was saved from.
fn sender_of(conn: &Connection, source: &str) -> Option<String> {
    let rest = source.strip_prefix("attachment:")?;
    let mut parts = rest.rsplitn(3, '/');
    let (_part, uid, folder) = (parts.next()?, parts.next()?.parse::<u32>().ok()?, parts.next()?);
    conn.query_row("SELECT from_name, from_address FROM messages WHERE folder = ?1 AND uid = ?2", rusqlite::params![folder, uid], |r| {
        Ok(format!("{} <{}>", r.get::<_, Option<String>>(0)?.unwrap_or_default(), r.get::<_, Option<String>>(1)?.unwrap_or_default()))
    })
    .ok()
}

/// Read the date and run the rules on one file whose text is `text`.
pub fn process_one(conn: &Connection, id: i64, text: &str, today: chrono::NaiveDate, now: i64) -> store::R<Option<i64>> {
    let f = crate::files::db::get_live(conn, id)?;
    if !text.trim().is_empty()
        && let Some(d) = date::extract(text, today)
    {
        store::set_auto_date(conn, id, &d.format("%Y-%m-%d").to_string(), now)?;
    }
    let folders: Vec<i64> = crate::files::db::path_of(conn, id)?.into_iter().filter(|p| p.id != id).map(|p| p.id).collect();
    let sender = sender_of(conn, &f.source);
    let facts = rules::Facts { name: &f.name, folders: &folders, text, sender: sender.as_deref() };
    let applied = rules::run(conn, id, &facts, now)?;
    if !applied.skipped.is_empty() {
        // Where it is now (a rule may have moved it).
        let path = crate::files::db::path_of(conn, id)?.iter().map(|p| p.name.as_str()).collect::<Vec<_>>().join("/");
        // Recording never stops the rules' changes.
        if let Err(e) = crate::db::activity_log::insert(conn, &skipped_entry(id, &path, &applied.skipped), now) {
            tracing::warn!(error = %e, "Activity log: could not record skipped document rule actions");
        }
    }
    store::mark_processed(conn, id, now)?;
    Ok(applied.moved_from)
}

/// The Activity log entry for rule actions skipped on the file at `path`
/// (English, as the log is; the app shows its own line from `details`).
pub fn skipped_entry(file_id: i64, path: &str, skipped: &[rules::Skipped]) -> crate::db::activity_log::NewEntry {
    use crate::activity_log::{clean, kind, outcome, source, trigger};
    let summary = skipped.iter().map(|s| format!("Rule \"{}\": {} skipped ({})", s.rule, s.action, s.why)).collect::<Vec<_>>().join("; ");
    crate::db::activity_log::NewEntry {
        source: source::FILES.to_string(),
        source_id: String::new(),
        source_name: "Files".to_string(),
        folder: Some(path.chars().take(200).collect()),
        kind: kind::DOC_RULES.to_string(),
        trigger: trigger::AUTO.to_string(),
        outcome: outcome::BLOCKED.to_string(),
        summary: clean(&summary),
        details: serde_json::json!({ "doc_rules": {
            "file_id": file_id,
            "skipped": skipped.iter().map(|s| serde_json::json!({ "rule_id": s.rule_id, "rule": s.rule, "action": s.action, "why": s.why })).collect::<Vec<_>>(),
        } }),
        ..Default::default()
    }
}

/// Process what is waiting in the user's files: those whose text is read
/// (or will not be). `has_reader`: a text reader is set up (without one,
/// nothing will ever be read, so files are processed without text).
///
/// Every waiting file is looked at, in batches: files read out of order
/// (the reader goes by priority, not by age) are not held back behind
/// older ones still waiting. Each file is done in a write transaction of
/// its own that first checks it is still waiting: the reader and a
/// reconcile may both process at once, and the rules run once.
pub fn process_ready(conn: &Connection, docs: &dyn Fn(i64) -> Option<FileDoc>, has_reader: bool, today: chrono::NaiveDate, now: i64) -> store::R<Processed> {
    let mut out = Processed::default();
    let mut after = 0;
    loop {
        let ids = store::unprocessed(conn, after, BATCH)?;
        let Some(&last) = ids.last() else { break };
        after = last;
        for &id in &ids {
            let text = match docs(id) {
                // Not in the index yet (added since its last reconcile): later.
                None => continue,
                Some(d) if (d.state == PENDING || d.state == RETRY) && has_reader => continue,
                Some(d) => d.text,
            };
            let tx = crate::db::write_tx(conn)?;
            if store::is_processed(&tx, id)? {
                continue;
            }
            // Gone meanwhile (the trash emptied): nothing to do.
            let Ok(f) = crate::files::db::get(&tx, id) else { continue };
            let before = f.parent_id.unwrap_or(0);
            match process_one(&tx, id, &text, today, now) {
                Ok(moved) => {
                    tx.commit()?;
                    out.files.push(id);
                    out.folders.push(before);
                    if moved.is_some() {
                        out.folders.push(crate::files::db::get(conn, id)?.parent_id.unwrap_or(0));
                    }
                }
                Err(e) => {
                    drop(tx);
                    tracing::debug!(error = ?e, "Files: document fields of a new file could not be set");
                    // Not again and again.
                    store::mark_processed(conn, id, now)?;
                }
            }
        }
        if ids.len() < BATCH {
            break;
        }
    }
    out.folders.sort_unstable();
    out.folders.dedup();
    Ok(out)
}

/// The user's waiting files, with their index; publishes what changed.
/// `has_reader`: the server reads files' text (else waiting files are done
/// without it).
pub async fn process(pools: &Arc<DbPoolManager>, engine: &Arc<SearchEngine>, user: &str, has_reader: bool) {
    if pools.gate().is_deleted(user) || !engine.has_files_index(user) {
        return;
    }
    let (e, u) = (engine.clone(), user.to_string());
    let Ok(Ok(ix)) = tokio::task::spawn_blocking(move || e.open_files_index(&u)).await else { return };
    let now = chrono::Utc::now();
    let done = crate::db::pool::with_user_db(pools, user, move |c| {
        process_ready(c, &|id| ix.get(id), has_reader, now.date_naive(), now.timestamp()).map_err(|e| format!("{e:?}"))
    })
    .await;
    match done {
        Ok(p) if !p.files.is_empty() => {
            if let Some(bus) = EVENTS.get() {
                bus.publish(user, MailEvent::FilesChanged { folders: p.folders, ids: p.files }).await;
            }
        }
        Ok(_) => {}
        Err(e) => tracing::debug!(error = %e, "Files: document fields of new files could not be set"),
    }
}
