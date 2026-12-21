//! Events wherever their calendar is: Rave's own calendars, a calendar
//! another user shares, Google, Outlook / Microsoft 365 (Graph) or a CalDAV
//! server. [`event_home`] says which one an event id is in; the calendar
//! routes and the agents' tools dispatch on it.

use serde::Deserialize;

use crate::db;

/// Which calendar an existing event is in (from its id): what a change,
/// deletion or answer dispatches on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EventHome {
    /// An Outlook / Microsoft 365 calendar (`cal:` of a Microsoft account).
    Graph,
    /// Another `cal:` calendar: a CalDAV server's, or a subscription
    /// (`subscription`; the CalDAV writer refuses those as read-only).
    CalDav { calendar: i64, subscription: bool },
    Google { account_id: i64, event_id: String },
    /// Rave's own calendars.
    Rave,
    /// A calendar another user shares with this one (`share:<share>:<event>`).
    Shared,
}

/// Where the event `id` is.
pub async fn event_home(pool: &db::pool::DbPoolManager, user_hash: &str, id: &str) -> Result<EventHome, String> {
    if id.starts_with("share:") {
        return Ok(EventHome::Shared);
    }
    if let Some((calendar, _)) = super::store::parse_cal_id(id) {
        let kind = db::pool::with_user_db(pool, user_hash, move |c| super::store::calendar_kind(c, calendar)).await?;
        return Ok(match kind.as_deref() {
            Some("graph") => EventHome::Graph,
            Some("caldav") => EventHome::CalDav { calendar, subscription: false },
            _ => EventHome::CalDav { calendar, subscription: true },
        });
    }
    if let Some((account_id, event_id)) = super::google::parse_id(id) {
        return Ok(EventHome::Google { account_id, event_id });
    }
    Ok(EventHome::Rave)
}

/// A Google calendar a new event goes into.
#[derive(Clone, Debug, Deserialize)]
pub struct GoogleTarget {
    pub account_id: i64,
    pub calendar_id: String,
}
