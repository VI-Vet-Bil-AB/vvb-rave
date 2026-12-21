//! Scheduling of events a CalDAV client writes. The server advertises
//! `calendar-auto-schedule` (RFC 6638), so iOS, Thunderbird and DAVx⁵ leave
//! invitations to Rave: after a PUT or DELETE of an event with guests, Rave
//! sends REQUEST / CANCEL / REPLY itself from the calendar's organizer
//! identity (docs/design/calendar-sharing-caldav.md §8, decision 8).
//!
//! The engine (`calendar::scheduling`, branch calendars-p3-invite) is not on
//! this branch yet: [`on_event_changed`] is the one call the CalDAV server
//! makes, and does nothing until it is wired to
//! `scheduling::schedule_object(services, session, from, before, after,
//! target, me)` with `SendAs::Calendar(id)`.

use crate::routes::AppServices;

/// Who wrote what, for the scheduling engine.
pub struct Change<'a> {
    /// The login whose app password made the change (the organizer when they
    /// organize the event; for a shared calendar, a member).
    pub actor: &'a str,
    /// The data directory holding the calendar (the owner's for a shared one).
    pub owner_hash: &'a str,
    /// `calendars.id` there.
    pub calendar_id: i64,
    /// The object before (`None`: new) and after (`None`: deleted), as the
    /// client sees it.
    pub before: Option<&'a str>,
    pub after: Option<&'a str>,
    /// `Schedule-Reply: F` on a DELETE: the client asked for no CANCEL/REPLY.
    pub quiet: bool,
}

/// Whether an object has guests (an ATTENDEE line): only those need scheduling.
pub fn has_guests(ics: Option<&str>) -> bool {
    ics.is_some_and(|t| t.lines().any(|l| l.len() >= 8 && l[..8].eq_ignore_ascii_case("ATTENDEE")))
}

/// A client wrote an event: Rave tells its guests.
// TODO(P3, calendars-p3-invite): call `calendar::scheduling::schedule_object`
// here (and write SCHEDULE-STATUS on the stored ATTENDEE lines); until then
// guests of events made on a phone are not told (docs/calendar.md says so).
pub async fn on_event_changed(_services: &AppServices, change: Change<'_>) {
    if change.quiet || !(has_guests(change.before) || has_guests(change.after)) {
        return;
    }
    tracing::debug!(actor = change.actor, owner = change.owner_hash, calendar = change.calendar_id, "CalDAV: an event with guests changed; invitations are not sent yet (scheduling engine not merged)");
}
