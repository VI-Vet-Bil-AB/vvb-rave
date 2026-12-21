//! Scheduling of events a CalDAV client writes. The server advertises
//! `calendar-auto-schedule` (RFC 6638), so iOS, Thunderbird and DAVx⁵ leave
//! invitations to Rave: after a PUT or DELETE of an event with guests, Rave
//! sends REQUEST / CANCEL itself through the scheduling engine
//! (`calendar::scheduling`, docs/design/calendar-sharing-caldav.md §8,
//! decision 8):
//!
//! - the user's own calendars: [`scheduling::schedule_object`] with the
//!   object as it was and as it is now, sent as the ORGANIZER the object names
//!   (`deliver::sender_for_address`: one of the user's identities or the
//!   login; anyone else's meeting sends nothing);
//! - a calendar shared with the user: [`scheduling::shared::schedule_member`],
//!   as the web does it (the member mails what they organize, from their own
//!   account; the event's state stays in the owner's database).
//!
//! Mail goes out with the user's kept login (as an agent's does,
//! `McpState::kept_session`). Without one nothing is sent. Either way the
//! stored object's ATTENDEE lines get a SCHEDULE-STATUS (RFC 6638 §7.3):
//! 1.1 in the outbox, 5.1 not sent; the client sees it at its next sync.

use rusqlite::{Connection, params};

use crate::auth::app_tokens::VerifiedToken;
use crate::calendar::ical_edit::Ical;
use crate::calendar::scheduling::{self, deliver::Outcome, own::OwnEvent};
use crate::calendar::sharing;
use crate::routes::AppServices;

/// Sent to the outbox.
const STATUS_SENT: &str = "1.1";
/// Not sent (refused, failed, or no mail login to send with).
const STATUS_NOT_SENT: &str = "5.1";

/// Where the event is.
pub enum Place {
    /// One of the user's own calendars.
    Own,
    /// A calendar shared with the user (the share's id).
    Shared(String),
}

/// What a client wrote.
pub struct Change {
    pub place: Place,
    /// The database holding the event (the owner's for a shared calendar).
    pub owner_hash: String,
    /// The master row's id there (also when deleted: the log names it).
    pub master_id: String,
    /// The object before (`None`: new) and after (`None`: deleted), as the
    /// client sees it.
    pub before: Option<String>,
    pub after: Option<String>,
    /// The event as it was, for a shared calendar (the engine compares rows).
    pub before_event: Option<OwnEvent>,
    /// `Schedule-Reply: F` on a DELETE: the client asked for no CANCEL.
    pub quiet: bool,
}

/// Whether an object has guests (an ATTENDEE line): only those need scheduling.
pub fn has_guests(ics: Option<&str>) -> bool {
    ics.is_some_and(|t| t.lines().any(|l| l.len() >= 8 && l[..8].eq_ignore_ascii_case("ATTENDEE")))
}

/// A client wrote an event: Rave tells its guests. `true` when the stored
/// object changed (SCHEDULE-STATUS written): the client must fetch it again.
pub async fn on_event_changed(services: &AppServices, token: &VerifiedToken, change: Change) -> bool {
    if change.quiet || !(has_guests(change.before.as_deref()) || has_guests(change.after.as_deref())) {
        return false;
    }
    let outcome = match services.mcp.kept_session(token, &services.config) {
        None => {
            tracing::info!("CalDAV: a meeting changed but there is no kept mail login to send its invitations with");
            Some(Outcome { status: "refused", guests: 0, method: None, from: None, code: Some("NO_LOGIN") })
        }
        Some(session) => {
            let me = crate::routes::calendar::my_addresses(&services.db_pool_manager, &session).await;
            let outcome = match &change.place {
                Place::Own => {
                    scheduling::schedule_object(services, &session, None, change.before.as_deref(), change.after.as_deref(), &change.master_id, &me).await
                }
                Place::Shared(share) => match sharing::resolve(&sharing::Env::of(services), &token.user_hash, share).await {
                    Ok(shared) => {
                        let after: Vec<String> = change.after.is_some().then(|| change.master_id.clone()).into_iter().collect();
                        scheduling::shared::schedule_member(services, &session, &shared, change.before_event, &after, &me, false).await
                    }
                    Err(_) => None,
                },
            };
            if outcome.as_ref().is_some_and(|o| o.status == "queued")
                && let Some(watch) = crate::realtime::background::global()
            {
                // The kept login was used: not dropped as unused.
                watch.touch(&token.user_hash).await;
            }
            outcome
        }
    };
    let status = match outcome.as_ref().map(|o| o.status) {
        Some("queued") => STATUS_SENT,
        Some("refused" | "failed") => STATUS_NOT_SENT,
        _ => return false,
    };
    if change.after.is_none() {
        return false;
    }
    let (id, own) = (change.master_id.clone(), matches!(change.place, Place::Own));
    let written = crate::db::pool::with_user_db(&services.db_pool_manager, &change.owner_hash, move |c| {
        record_status(c, &id, status, own && status == STATUS_SENT)
    })
    .await;
    match written {
        Ok(changed) => changed,
        Err(e) => {
            tracing::warn!(error = %e, "CalDAV: writing SCHEDULE-STATUS failed");
            false
        }
    }
}

/// SCHEDULE-STATUS on the guests' ATTENDEE lines of the stored object (not
/// the organizer's own line). `organizes`: the user sent the invitations of
/// an event of their own calendar, so answers coming back by mail apply to it.
fn record_status(c: &Connection, master_id: &str, status: &str, organizes: bool) -> Result<bool, String> {
    let raw: Option<String> = c
        .query_row("SELECT raw_ical FROM calendar_events WHERE id = ?1", [master_id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let Some(text) = raw.and_then(|r| with_status(&r, status)) else { return Ok(false) };
    c.execute(
        "UPDATE calendar_events SET raw_ical = ?2, i_organize = CASE WHEN ?3 THEN 1 ELSE i_organize END WHERE id = ?1",
        params![master_id, text, organizes],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}

/// The object with `SCHEDULE-STATUS=status` on each guest's ATTENDEE line;
/// `None` when nothing changes.
pub fn with_status(raw: &str, status: &str) -> Option<String> {
    let mut ical = Ical::parse(raw)?;
    let mut changed = false;
    for comp in ical.components_mut() {
        if comp.kind() != "VEVENT" {
            continue;
        }
        let organizer = comp.value("ORGANIZER").map(scheduling::address_of);
        let lines: Vec<_> = comp.get_all("ATTENDEE").into_iter().cloned().collect();
        for l in lines {
            if organizer.as_deref() == Some(scheduling::address_of(l.value()).as_str()) || l.param("SCHEDULE-STATUS").as_deref() == Some(status) {
                continue;
            }
            comp.replace_line(&l, &l.with_param("SCHEDULE-STATUS", status));
            changed = true;
        }
    }
    changed.then(|| ical.text())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guests_get_a_schedule_status_and_the_organizer_not() {
        let raw = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:m@x\r\nDTSTART:20270101T090000Z\r\nORGANIZER:mailto:alice@example.com\r\n\
ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@example.com\r\nATTENDEE;CN=Guest;PARTSTAT=NEEDS-ACTION:mailto:guest@example.org\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let out = with_status(raw, STATUS_SENT).unwrap();
        assert!(out.contains("ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@example.com\r\n"), "{out}");
        assert!(out.replace("\r\n ", "").contains("PARTSTAT=NEEDS-ACTION;SCHEDULE-STATUS=1.1:mailto:guest@example.org"), "{out}");
        assert_eq!(with_status(&out, STATUS_SENT), None, "already there");
        assert!(with_status(&out, STATUS_NOT_SENT).unwrap().contains("SCHEDULE-STATUS=5.1"));
        assert!(has_guests(Some(raw)) && !has_guests(Some("BEGIN:VEVENT")) && !has_guests(None));
    }
}
