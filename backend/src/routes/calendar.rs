use std::sync::Arc;

use axum::extract::{Path, Query};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::calendar::ics;
use crate::calendar::sharing::{self, ShareError};
use crate::db;
use crate::db::calendar::{CreateEvent, UpdateCalendarSettings, UpdateEvent};
use crate::db::calendars::CalendarsError;
use crate::error::AppError;
use crate::routes::AppServices;

// ---------------------------------------------------------------------------
// Query / request types
// ---------------------------------------------------------------------------

/// Query parameters for `GET /api/calendar/events`.
#[derive(Deserialize)]
pub struct ListEventsParams {
    /// Start of the time range (ISO 8601).
    pub start: String,
    /// End of the time range (ISO 8601).
    pub end: String,
}

/// JSON body for `POST /api/calendar/meeting-templates`.
#[derive(Deserialize)]
pub struct CreateMeetingTemplateRequest {
    pub name: String,
    pub url_template: String,
    #[serde(default)]
    pub icon: String,
}

/// Query parameters for `POST /api/calendar/events/import-ics`.
#[derive(Deserialize, Default)]
pub struct ImportIcsParams {
    /// One of the user's own calendars; the default when not given.
    #[serde(default)]
    pub calendar: Option<i64>,
}

/// Response for ICS import.
#[derive(Serialize)]
pub struct ImportIcsResponse {
    pub created: usize,
    pub skipped: usize,
    pub events: Vec<db::calendar::CalendarEvent>,
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/events?start=...&end=...`
///
/// List events within a time range.
pub async fn list_events(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Query(params): Query<ListEventsParams>,
) -> Result<Response, AppError> {
    let events = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let mut events = db::calendar::list_events(conn, &params.start, &params.end)?;
        for e in &mut events {
            e.calendars = vec![format!("rave:{}", e.calendar_id.unwrap_or(1))];
        }
        // Other calendars' events (Google, subscriptions), minus meetings
        // already in Rave's own calendar; those name the other calendars
        // too, so hiding Rave's in the quick list leaves them shown.
        let own: std::collections::HashMap<String, usize> = events
            .iter()
            .enumerate()
            .filter_map(|(i, e)| e.source_uid.as_ref().map(|u| (format!("{u}|{}", e.start_time), i)))
            .collect();
        let remote = crate::calendar::store::events_in_range(conn, &params.start, &params.end).unwrap_or_default();
        let mut shown = Vec::with_capacity(remote.len());
        for g in remote {
            match g.source_uid.as_ref().and_then(|u| own.get(&format!("{u}|{}", g.start_time))) {
                Some(&at) => {
                    for c in g.calendars {
                        if !events[at].calendars.contains(&c) {
                            events[at].calendars.push(c);
                        }
                    }
                }
                None => shown.push(g),
            }
        }
        events.extend(shown);
        Ok(events)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    // Fetch changes from Google in the background (at most once a minute).
    if let Some(g) = crate::calendar::google::global() {
        g.sync_soon(Arc::clone(&db_pool_manager), &session.user_hash);
    }

    Ok(Json(serde_json::json!({ "events": events })).into_response())
}

/// `GET /api/calendar/events?start=...&end=...` in the web app: the user's
/// calendars ([`list_events`], which agents use) and the calendars other
/// users share with them (`calendar::sharing`; never an agent's).
pub async fn list_events_web(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Query(params): Query<ListEventsParams>,
) -> Result<Response, AppError> {
    let shared = sharing::list_events(&sharing::Env::of(&services), &session.user_hash, &params.start, &params.end).await;
    let own = list_events(Extension(session), Extension(services.db_pool_manager.clone()), Query(params)).await?;
    let shared = match shared {
        Ok(s) if !s.is_empty() => s,
        Ok(_) => return Ok(own),
        Err(e) => {
            tracing::warn!(error = ?e, "Calendars shared with the user could not be listed");
            return Ok(own);
        }
    };
    let bytes = axum::body::to_bytes(own.into_body(), usize::MAX).await.map_err(|e| AppError::InternalError(e.to_string()))?;
    let mut v: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| AppError::InternalError(e.to_string()))?;
    if let Some(list) = v["events"].as_array_mut() {
        list.extend(shared.into_iter().filter_map(|e| serde_json::to_value(e).ok()));
    }
    Ok(Json(v).into_response())
}

/// `GET /api/calendar/events/{id}` in the web app: also an event of a
/// calendar shared with the user (`share:<share>:<event>`).
pub async fn get_event_web(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    if id.starts_with("share:") {
        let e = sharing::get_event(&sharing::Env::of(&services), &session.user_hash, &id).await.map_err(share_error)?;
        return Ok(Json(e).into_response());
    }
    get_event(Extension(session), Extension(services.db_pool_manager.clone()), Path(id)).await
}

/// `GET /api/calendar/events/{id}`
///
/// Get a single event by ID.
pub async fn get_event(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    // A shared calendar's event is never reached here (agents use this).
    if id.starts_with("share:") {
        return Err(AppError::NotFound(format!("Event '{id}' not found")));
    }
    let event = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| {
            if crate::calendar::store::is_remote_id(&id) {
                crate::calendar::store::get_event(conn, &id)
            } else {
                db::calendar::get_event(conn, &id)
            }
        }
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    let Some(mut event) = event else { return Err(AppError::NotFound(format!("Event '{id}' not found"))) };
    // A CalDAV meeting someone else organizes: no editing, an answer instead.
    if event.source == "caldav" {
        let me = my_addresses(&db_pool_manager, &session).await;
        let eid = id.clone();
        if let Ok(Some((guest, answer))) =
            db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |c| crate::calendar::caldav_accounts::edit::viewer_state(c, &eid, &me)).await
        {
            event.guest_copy = guest;
            event.my_response = answer;
        }
    }
    Ok(Json(event).into_response())
}

/// `POST /api/calendar/events`
///
/// Create a new calendar event.
/// Where a new event goes when it is not Rav's own calendar.
#[derive(serde::Deserialize)]
pub struct GoogleTarget {
    pub account_id: i64,
    pub calendar_id: String,
}

#[derive(serde::Deserialize)]
pub struct CreateEventBody {
    #[serde(flatten)]
    pub event: CreateEvent,
    /// Create the event in this Google calendar instead.
    #[serde(default)]
    pub google: Option<GoogleTarget>,
    /// Or in this CalDAV calendar (`cal_calendars.id`).
    #[serde(default)]
    pub caldav: Option<i64>,
    /// Or in this Outlook / Microsoft 365 calendar (`cal_calendars.id`).
    #[serde(default)]
    pub graph: Option<i64>,
    /// Or in this one of Rave's own calendars (`calendars.id`); the default
    /// when none of these is given.
    #[serde(default)]
    pub calendar: Option<i64>,
    /// Or in this calendar another user shares with this one (a share id,
    /// `write` role; `calendar::sharing`). Never for agents.
    #[serde(default)]
    pub shared: Option<String>,
    /// IANA zone of the event's local times (the browser's), for Google.
    #[serde(default)]
    pub time_zone: Option<String>,
    /// Google: the guests are not told (an agent without `mail.send`).
    /// Outlook and CalDAV servers decide themselves; agents check first.
    #[serde(default)]
    pub quiet: bool,
}

fn attendee_list(json: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(json).unwrap_or_default().into_iter().filter(|a| a.contains('@')).collect()
}

/// The Google event as stored after a change, or only "saved" when it is not
/// (yet) here: a series whose instances come with the next sync.
async fn google_event_response(db_pool_manager: &db::pool::DbPoolManager, user_hash: &str, id: Option<String>) -> Result<Response, AppError> {
    let Some(id) = id else { return Ok(Json(serde_json::json!({ "status": "saved" })).into_response()) };
    let event = db::pool::with_user_db(db_pool_manager, user_hash, move |conn| crate::calendar::store::get_event(conn, &id))
        .await
        .map_err(AppError::InternalError)?;
    Ok(match event {
        Some(e) => Json(e).into_response(),
        None => Json(serde_json::json!({ "status": "saved" })).into_response(),
    })
}

/// Which occurrences of a recurring event a change or deletion applies to
/// (`?scope=this|following|all`; this when not given).
#[derive(Deserialize, Default)]
pub struct ScopeQuery {
    #[serde(default)]
    pub scope: db::calendar_series::Scope,
    /// Google: the guests are not told (see [`CreateEventBody::quiet`]).
    #[serde(default)]
    pub quiet: bool,
}

/// A repeat rule from the form, checked (`None` and `Some("")` pass).
fn checked_rule(rule: Option<String>) -> Result<Option<String>, AppError> {
    match rule {
        Some(r) if !r.trim().is_empty() => db::calendar_series::validate_rule(&r).map(Some).map_err(|e| {
            AppError::BadRequest(format!("Invalid repeat rule: {e}"))
                .with_code(crate::error::codes::CALENDAR_RECURRENCE_INVALID)
                .with_detail(e)
        }),
        other => Ok(other.map(|_| String::new())),
    }
}

/// A Google refusal as an API error: 403 with its own code when only the
/// organizer may change the event.
fn google_refusal(e: String) -> AppError {
    if e == crate::calendar::google::NOT_ORGANIZER {
        return AppError::Status {
            status: axum::http::StatusCode::FORBIDDEN,
            code: crate::error::codes::CALENDAR_NOT_ORGANIZER,
            message: e,
        };
    }
    AppError::BadRequest(e)
}

pub async fn create_event(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    body: Json<CreateEventBody>,
) -> Result<Response, AppError> {
    let (user, pool) = (session.user_hash.clone(), services.db_pool_manager.clone());
    let created = create_event_in(Extension(session), &services, body).await;
    if created.is_ok() {
        pool.stats().bump(&user, crate::internal_stats::Key::CalendarCreated);
    }
    created
}

async fn create_event_in(
    Extension(session): Extension<SessionState>,
    services: &AppServices,
    Json(CreateEventBody { event: mut body, google, caldav, graph, calendar, shared, time_zone, quiet }): Json<CreateEventBody>,
) -> Result<Response, AppError> {
    let db_pool_manager = services.db_pool_manager.clone();
    if body.title.trim().is_empty() {
        return Err(AppError::BadRequest("Title is required".to_string()));
    }
    if body.start_time.trim().is_empty() {
        return Err(AppError::BadRequest("Start time is required".to_string()));
    }
    if body.end_time.trim().is_empty() {
        return Err(AppError::BadRequest("End time is required".to_string()));
    }
    body.recurrence_rule = checked_rule(body.recurrence_rule.take())?.filter(|r| !r.is_empty());

    if let Some(target) = google {
        let g = crate::calendar::google::global()
            .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
        let input = crate::calendar::google::EventInput {
            title: body.title.clone(),
            description: body.description.clone(),
            location: body.location.clone(),
            start_time: body.start_time.clone(),
            end_time: body.end_time.clone(),
            all_day: body.all_day,
            attendees: attendee_list(&body.attendees),
            time_zone,
            recurrence: body.recurrence_rule.clone(),
            quiet,
        };
        let id = g
            .create_event(&db_pool_manager, &session.user_hash, target.account_id, &target.calendar_id, &input)
            .await
            .map_err(|e| {
                tracing::warn!(error = %e, "Creating Google event failed");
                google_refusal(e)
            })?;
        let resp = google_event_response(&db_pool_manager, &session.user_hash, id).await?;
        return Ok((axum::http::StatusCode::CREATED, resp).into_response());
    }

    if let Some(calendar) = graph {
        let zone = form_zone(&db_pool_manager, &session.user_hash, time_zone.as_deref()).await;
        let input = edit_input(&body, zone);
        let id = graph_service()?.create_event(&session.user_hash, calendar, &input).await.map_err(caldav_refusal)?;
        let resp = google_event_response(&db_pool_manager, &session.user_hash, id).await?;
        return Ok((axum::http::StatusCode::CREATED, resp).into_response());
    }

    if let Some(calendar) = caldav {
        let svc = caldav_service()?;
        let me = my_addresses(&db_pool_manager, &session).await;
        let zone = form_zone(&db_pool_manager, &session.user_hash, time_zone.as_deref()).await;
        let input = crate::calendar::caldav_accounts::edit::EventInput {
            title: body.title.clone(),
            description: body.description.clone(),
            location: body.location.clone(),
            start: body.start_time.clone(),
            end: body.end_time.clone(),
            all_day: body.all_day,
            zone,
            meeting_url: body.meeting_url.clone(),
            attendees: attendee_list(&body.attendees),
            rule: body.recurrence_rule.clone(),
            reminder_minutes: body.reminder_minutes,
        };
        let id = svc.create_event(&session.user_hash, calendar, &input, &me).await.map_err(caldav_refusal)?;
        let resp = google_event_response(&db_pool_manager, &session.user_hash, id).await?;
        return Ok((axum::http::StatusCode::CREATED, resp).into_response());
    }

    // The form's times are floating, in the browser's zone: kept with the
    // event so its reminders fire at the right instant.
    body.time_zone = db::calendar::valid_time_zone(time_zone.as_deref());
    db::calendar_series::prepare_new_rule(&mut body).map_err(AppError::BadRequest)?;

    if let Some(share) = shared {
        let env = sharing::Env::of(services);
        let done = sharing::create_event(&env, &session.user_hash, &session.email, &share, body).await.map_err(share_error)?;
        sharing::changed(&env, &services.event_bus, &done.shared.share.owner_hash, &[done.shared.calendar_id], &[]).await;
        let event = done.event.ok_or_else(|| AppError::InternalError("Event not found after insert".to_string()))?;
        return Ok((axum::http::StatusCode::CREATED, Json(event)).into_response());
    }

    let login = session.email.clone();
    let event = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let calendar = match db::calendars::resolve(conn, calendar) {
            Ok(c) => c,
            Err(e) => return Ok(Err(e)),
        };
        db::calendar::remember_time_zone(conn, body.time_zone.as_deref())?;
        let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
        let event = db::calendar::create_event_in(&tx, &body, Some(calendar))?;
        db::calendar::mark_author(&tx, &event.id, &login)?;
        let event = db::calendar::get_event(&tx, &event.id)?.ok_or("Event not found after insert")?;
        tx.commit().map_err(|e| e.to_string())?;
        prune_changes(conn);
        Ok(Ok(event))
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
    .map_err(calendars_error)?;
    notify(services, &session.user_hash, event.calendar_id, None).await;

    Ok((axum::http::StatusCode::CREATED, Json(event)).into_response())
}

/// `PUT /api/calendar/events/{id}`
///
/// Update an existing calendar event.
#[derive(serde::Deserialize)]
pub struct UpdateEventBody {
    #[serde(flatten)]
    pub event: UpdateEvent,
    #[serde(default)]
    pub time_zone: Option<String>,
    /// An event of Rave's own calendars moves to this one of them (a series
    /// whole, whatever `scope` says). Ignored for other calendars' events.
    #[serde(default)]
    pub calendar_id: Option<i64>,
}

pub async fn update_event(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<String>,
    Query(ScopeQuery { scope, quiet }): Query<ScopeQuery>,
    Json(UpdateEventBody { event: mut body, time_zone, calendar_id }): Json<UpdateEventBody>,
) -> Result<Response, AppError> {
    let db_pool_manager = services.db_pool_manager.clone();
    body.recurrence_rule = checked_rule(body.recurrence_rule.take())?;
    let home = event_home(&db_pool_manager, &session.user_hash, &id).await?;
    match home {
        EventHome::Rave => {
            return update_rave_event(&services, &session, id, RaveChange { body, time_zone, calendar_id, scope }).await;
        }
        EventHome::Shared => {
            // Moving to another calendar is not offered for a shared calendar's events.
            body.time_zone = db::calendar::valid_time_zone(time_zone.as_deref());
            let env = sharing::Env::of(&services);
            let done = sharing::update_event(&env, &session.user_hash, &session.email, &id, body, scope).await.map_err(share_error)?;
            sharing::changed(&env, &services.event_bus, &done.shared.share.owner_hash, &[done.shared.calendar_id], &[]).await;
            return match done.event {
                Some(e) => Ok(Json(e).into_response()),
                None => Err(AppError::NotFound(format!("Event '{id}' not found"))),
            };
        }
        _ => {}
    }
    // Refused before anything is read where the calendar cannot be written.
    match home {
        EventHome::CalDav => {
            caldav_service()?;
        }
        EventHome::Google { .. } if crate::calendar::google::global().is_none() => {
            return Err(AppError::ServiceUnavailable("Google calendars are not set up".to_string()));
        }
        _ => {}
    }
    // Changed fields over the event as it is now.
    let current = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| crate::calendar::store::get_event(conn, &id)
    })
    .await
    .map_err(AppError::InternalError)?
    .ok_or_else(|| AppError::NotFound(format!("Event '{id}' not found")))?;
    let new_id = match home {
        EventHome::Graph | EventHome::CalDav => {
            let zone = form_zone(&db_pool_manager, &session.user_hash, time_zone.as_deref()).await;
            let graph = matches!(home, EventHome::Graph);
            let input = crate::calendar::caldav_accounts::edit::EventInput {
                title: body.title.unwrap_or(current.title),
                description: body.description.unwrap_or(current.description),
                location: body.location.unwrap_or(current.location),
                start: body.start_time.unwrap_or(current.start_time),
                end: body.end_time.unwrap_or(current.end_time),
                all_day: body.all_day.unwrap_or(current.all_day),
                zone,
                meeting_url: if graph { None } else { body.meeting_url },
                attendees: attendee_list(&body.attendees.unwrap_or(current.attendees)),
                rule: body.recurrence_rule,
                reminder_minutes: body.reminder_minutes,
            };
            if graph {
                graph_service()?.update_event(&session.user_hash, &id, &input, scope).await.map_err(caldav_refusal)?
            } else {
                let svc = caldav_service()?;
                let me = my_addresses(&db_pool_manager, &session).await;
                svc.update_event(&session.user_hash, &id, &input, scope, &me).await.map_err(caldav_refusal)?
            }
        }
        EventHome::Google { account_id, event_id } => {
            let g = crate::calendar::google::global()
                .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
            let input = crate::calendar::google::EventInput {
                title: body.title.unwrap_or(current.title),
                description: body.description.unwrap_or(current.description),
                location: body.location.unwrap_or(current.location),
                start_time: body.start_time.unwrap_or(current.start_time),
                end_time: body.end_time.unwrap_or(current.end_time),
                all_day: body.all_day.unwrap_or(current.all_day),
                attendees: attendee_list(&body.attendees.unwrap_or(current.attendees)),
                time_zone,
                recurrence: body.recurrence_rule,
                quiet,
            };
            g.update_event(&db_pool_manager, &session.user_hash, account_id, &event_id, &input, scope).await.map_err(|e| {
                tracing::warn!(error = %e, "Updating Google event failed");
                google_refusal(e)
            })?
        }
        EventHome::Rave | EventHome::Shared => unreachable!("handled above"),
    };
    google_event_response(&db_pool_manager, &session.user_hash, new_id).await
}

/// A change to an event of Rave's own calendars, maybe to another of them.
struct RaveChange {
    body: UpdateEvent,
    time_zone: Option<String>,
    calendar_id: Option<i64>,
    scope: db::calendar_series::Scope,
}

async fn update_rave_event(
    services: &AppServices,
    session: &SessionState,
    id: String,
    RaveChange { mut body, time_zone, calendar_id, scope }: RaveChange,
) -> Result<Response, AppError> {
    body.time_zone = db::calendar::valid_time_zone(time_zone.as_deref());
    let login = session.email.clone();
    let updated = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| {
            // Moved first, in one transaction with the change: a series moves whole.
            let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
            // An event with guests that a member organizes keeps its times,
            // guests and calendar unless they change them (the owner too).
            if let Some(current) = db::calendar::get_event(&tx, &id)? {
                let leaves = calendar_id.is_some_and(|to| Some(to) != current.calendar_id);
                let change = (!leaves).then_some(&body);
                if let Err(e) = sharing::check_organizer(&current, change, &login, &login) {
                    return Ok(Err(Refused::Share(e)));
                }
            }
            let from = match calendar_id {
                Some(to) => match db::calendars::move_event(&tx, &id, to) {
                    Ok(Some(from)) => Some(from),
                    Ok(None) => return Ok(Ok(None)),
                    Err(e) => return Ok(Err(Refused::Calendars(e))),
                },
                None => None,
            };
            db::calendar::remember_time_zone(&tx, body.time_zone.as_deref())?;
            let Some(updated) = db::calendar_series::update_scoped(&tx, &id, &body, scope)? else { return Ok(Ok(None)) };
            db::calendar::mark_author(&tx, &updated.id, &login)?;
            let mut updated: Vec<_> = db::calendar::get_event(&tx, &updated.id)?.into_iter().collect();
            db::calendars::fill_colors(&tx, &mut updated).map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            Ok(Ok(updated.pop().map(|e| (e, from))))
        }
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
    .map_err(Refused::into_error)?;

    match updated {
        Some((event, from)) => {
            notify(services, &session.user_hash, event.calendar_id, from.filter(|f| Some(*f) != event.calendar_id)).await;
            Ok(Json(event).into_response())
        }
        None => Err(AppError::NotFound(format!("Event '{id}' not found"))),
    }
}

fn read_only() -> AppError {
    AppError::Status {
        status: axum::http::StatusCode::FORBIDDEN,
        code: crate::calendar::subscriptions::api_codes::READ_ONLY,
        message: "This calendar is read-only".to_string(),
    }
}

/// Microsoft calendars (not in demo mode, nor without Microsoft sign-in).
fn graph_service() -> Result<&'static Arc<crate::calendar::graph_accounts::GraphAccounts>, AppError> {
    crate::calendar::graph_accounts::global().ok_or_else(read_only)
}

/// A change to Rave's own calendars that was refused: by the calendars, or
/// by a shared calendar's rules (only its organizer moves an event with guests).
enum Refused {
    Calendars(CalendarsError),
    Share(ShareError),
}

impl Refused {
    fn into_error(self) -> AppError {
        match self {
            Refused::Calendars(e) => calendars_error(e),
            Refused::Share(e) => share_error(e),
        }
    }
}

/// Which calendar an event id is in: what the event routes dispatch on.
enum EventHome {
    /// An Outlook / Microsoft 365 calendar (`cal:` of a Microsoft account).
    Graph,
    /// Another `cal:` calendar: a CalDAV server's (subscriptions are refused
    /// there as read-only).
    CalDav,
    Google { account_id: i64, event_id: String },
    /// Rave's own calendars.
    Rave,
    /// A calendar another user shares with this one (`share:<share>:<event>`).
    Shared,
}

async fn event_home(pool: &db::pool::DbPoolManager, user_hash: &str, id: &str) -> Result<EventHome, AppError> {
    if id.starts_with("share:") {
        return Ok(EventHome::Shared);
    }
    if is_graph_event(pool, user_hash, id).await? {
        return Ok(EventHome::Graph);
    }
    if crate::calendar::store::parse_cal_id(id).is_some() {
        return Ok(EventHome::CalDav);
    }
    if let Some((account_id, event_id)) = crate::calendar::google::parse_id(id) {
        return Ok(EventHome::Google { account_id, event_id });
    }
    Ok(EventHome::Rave)
}

/// Whether an id names an event of an Outlook / Microsoft 365 calendar.
async fn is_graph_event(pool: &db::pool::DbPoolManager, user_hash: &str, id: &str) -> Result<bool, AppError> {
    let Some((cal, _)) = crate::calendar::store::parse_cal_id(id) else { return Ok(false) };
    let kind = db::pool::with_user_db(pool, user_hash, move |c| crate::calendar::store::calendar_kind(c, cal)).await.map_err(AppError::InternalError)?;
    Ok(kind.as_deref() == Some("graph"))
}

/// A new event from the form as the calendar writers take it.
fn edit_input(body: &CreateEvent, zone: chrono_tz::Tz) -> crate::calendar::caldav_accounts::edit::EventInput {
    crate::calendar::caldav_accounts::edit::EventInput {
        title: body.title.clone(),
        description: body.description.clone(),
        location: body.location.clone(),
        start: body.start_time.clone(),
        end: body.end_time.clone(),
        all_day: body.all_day,
        zone,
        meeting_url: body.meeting_url.clone(),
        attendees: attendee_list(&body.attendees),
        rule: body.recurrence_rule.clone(),
        reminder_minutes: body.reminder_minutes,
    }
}

/// CalDAV accounts (not in demo mode, where every `cal:` event is read-only).
pub(crate) fn caldav_service() -> Result<&'static Arc<crate::calendar::caldav_accounts::CalDavAccounts>, AppError> {
    crate::calendar::caldav_accounts::global().ok_or_else(read_only)
}

/// A CalDAV write that did not happen, as an API error.
pub(crate) fn caldav_refusal(e: crate::calendar::caldav_accounts::edit::EditError) -> AppError {
    use crate::calendar::caldav_accounts::edit::EditError;
    use crate::error::codes;
    match e {
        EditError::NotFound => AppError::NotFound("Event not found".to_string()),
        EditError::ReadOnly => read_only(),
        EditError::NotOrganizer => AppError::Status {
            status: axum::http::StatusCode::FORBIDDEN,
            code: codes::CALENDAR_NOT_ORGANIZER,
            message: "Only the organizer can change this event".to_string(),
        },
        EditError::Conflict => AppError::Status {
            status: axum::http::StatusCode::CONFLICT,
            code: codes::CALENDAR_CONFLICT,
            message: "The event was changed elsewhere and has been reloaded".to_string(),
        },
        EditError::Invalid(m) => AppError::BadRequest(m),
        EditError::Server(f) => {
            tracing::warn!(error = %f, "CalDAV write failed");
            AppError::Status { status: axum::http::StatusCode::BAD_GATEWAY, code: codes::CALENDAR_SERVER_FAILED, message: format!("The calendar server refused the change ({f})") }
                .with_code(codes::CALENDAR_SERVER_FAILED)
                .with_detail(f.code)
        }
        EditError::Internal(m) => AppError::InternalError(m),
    }
}

/// The user's addresses (identities and login), to know their ATTENDEE line
/// and to organize meetings as.
pub(crate) async fn my_addresses(pool: &db::pool::DbPoolManager, session: &SessionState) -> Vec<String> {
    let mut out: Vec<String> = vec![session.email.clone()];
    let found = db::pool::with_user_db(pool, &session.user_hash, |c| {
        let mut all: Vec<String> = db::identities::list_identities(c)?.into_iter().map(|i| i.email).collect();
        // Connected accounts (mail, Microsoft) and Google accounts: their
        // addresses are the user's too.
        let mut st = c
            .prepare("SELECT username FROM fetch_accounts UNION SELECT email FROM google_accounts")
            .map_err(|e| e.to_string())?;
        let more = st.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
        for a in more {
            let a = a.map_err(|e| e.to_string())?;
            if a.contains('@') {
                all.push(a);
            }
        }
        Ok(all)
    })
    .await;
    if let Ok(found) = found {
        out.extend(found);
    }
    out
}

/// The zone of the form's floating times: the browser's, else the one last
/// remembered, else UTC.
async fn form_zone(pool: &db::pool::DbPoolManager, user_hash: &str, given: Option<&str>) -> chrono_tz::Tz {
    if let Some(z) = db::calendar::valid_time_zone(given).and_then(|z| z.parse().ok()) {
        let remember = given.map(str::to_string);
        let _ = db::pool::with_user_db(pool, user_hash, move |c| db::calendar::remember_time_zone(c, remember.as_deref())).await;
        return z;
    }
    db::pool::with_user_db(pool, user_hash, |c| Ok(db::calendar::saved_time_zone(c)))
        .await
        .ok()
        .flatten()
        .and_then(|z| z.parse().ok())
        .unwrap_or(chrono_tz::UTC)
}

/// `DELETE /api/calendar/events/{id}`
///
/// Delete a calendar event.
pub async fn delete_event(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<String>,
    Query(ScopeQuery { scope, quiet }): Query<ScopeQuery>,
) -> Result<Response, AppError> {
    let db_pool_manager = services.db_pool_manager.clone();
    match event_home(&db_pool_manager, &session.user_hash, &id).await? {
        EventHome::Shared => {
            let env = sharing::Env::of(&services);
            let s = sharing::delete_event(&env, &session.user_hash, &session.email, &id, scope).await.map_err(share_error)?;
            sharing::changed(&env, &services.event_bus, &s.share.owner_hash, &[s.calendar_id], &[]).await;
            return Ok(Json(serde_json::json!({ "status": "deleted" })).into_response());
        }
        EventHome::Graph => {
            graph_service()?.delete_event(&session.user_hash, &id, scope).await.map_err(caldav_refusal)?;
            return Ok(Json(serde_json::json!({ "status": "deleted" })).into_response());
        }
        EventHome::CalDav => {
            let me = my_addresses(&db_pool_manager, &session).await;
            caldav_service()?.delete_event(&session.user_hash, &id, scope, &me).await.map_err(caldav_refusal)?;
            return Ok(Json(serde_json::json!({ "status": "deleted" })).into_response());
        }
        EventHome::Google { account_id, event_id } => {
            let g = crate::calendar::google::global()
                .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
            g.delete_event(&db_pool_manager, &session.user_hash, account_id, &event_id, scope, quiet)
                .await
                .map_err(google_refusal)?;
            return Ok(Json(serde_json::json!({ "status": "deleted" })).into_response());
        }
        EventHome::Rave => {}
    }
    let login = session.email.clone();
    let deleted = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| {
            let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
            // Only its organizer deletes an event with guests (`calendar::sharing`).
            if let Some(current) = db::calendar::get_event(&tx, &id)?
                && let Err(e) = sharing::check_organizer(&current, None, &login, &login)
            {
                return Ok(Err(e));
            }
            let calendar = db::calendars::calendar_of(&tx, &id).map_err(|e| e.to_string())?;
            let done = db::calendar_series::delete_scoped(&tx, &id, scope)?;
            tx.commit().map_err(|e| e.to_string())?;
            Ok(Ok(done.then_some(calendar)))
        }
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
    .map_err(share_error)?;

    if let Some(calendar) = deleted {
        notify(&services, &session.user_hash, calendar, None).await;
        Ok(Json(serde_json::json!({ "status": "deleted" })).into_response())
    } else {
        Err(AppError::NotFound(format!("Event '{id}' not found")))
    }
}

/// `POST /api/calendar/events/import-ics?calendar=<id>`
///
/// Import events from ICS text into one of the user's calendars (the
/// default when not given). Deduplicates by source_uid.
pub async fn import_ics(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Query(ImportIcsParams { calendar }): Query<ImportIcsParams>,
    body: String,
) -> Result<Response, AppError> {
    let db_pool_manager = services.db_pool_manager.clone();
    if body.trim().is_empty() {
        return Err(AppError::BadRequest("Empty ICS body".to_string()));
    }

    let parsed = ics::parse_ics(&body)
        .map_err(|e| AppError::BadRequest(format!("Failed to parse ICS: {e}")))?;

    let found = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let calendar = match db::calendars::resolve(conn, calendar) {
            Ok(c) => c,
            Err(e) => return Ok(Err(e)),
        };
        let mut created_events = Vec::new();
        let mut skipped = 0usize;

        for event_data in parsed {
            // Deduplicate by source_uid
            if let Some(ref uid) = event_data.source_uid
                && let Ok(Some(_)) = db::calendar::find_event_by_source_uid(conn, uid)
            {
                skipped += 1;
                continue;
            }

            match db::calendar::create_event_in(conn, &event_data, Some(calendar)) {
                Ok(event) => created_events.push(event),
                Err(e) => {
                    tracing::warn!("Failed to create imported event: {e}");
                    skipped += 1;
                }
            }
        }
        prune_changes(conn);

        Ok(Ok((created_events, skipped, calendar)))
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
    .map_err(calendars_error)?;
    let (created_events, skipped, calendar) = found;
    if !created_events.is_empty() {
        notify(&services, &session.user_hash, Some(calendar), None).await;
    }

    Ok(Json(ImportIcsResponse {
        created: created_events.len(),
        skipped,
        events: created_events,
    })
    .into_response())
}

// ---------------------------------------------------------------------------
// Rave's own calendars
// ---------------------------------------------------------------------------

/// Tells the user's open Rave (every device) that own calendars changed,
/// and every member of those of them shared with others: the calendar view
/// loads again at once.
pub(crate) async fn notify(services: &AppServices, user_hash: &str, changed: Option<i64>, also: Option<i64>) {
    let calendars: Vec<i64> = changed.into_iter().chain(also).collect();
    sharing::changed(&sharing::Env::of(services), &services.event_bus, user_hash, &calendars, &[]).await;
}

/// Old entries of the calendars' change log go (best effort).
fn prune_changes(conn: &rusqlite::Connection) {
    if let Err(e) = db::calendars::prune_changes(conn, chrono::Utc::now().timestamp()) {
        tracing::debug!(error = %e, "Pruning the calendar change log failed");
    }
}

/// A refused change to the user's calendars as an API error.
fn calendars_error(e: CalendarsError) -> AppError {
    use crate::error::codes;
    let status = |status, code, e: CalendarsError| AppError::Status { status, code, message: e.to_string() };
    match e {
        CalendarsError::NotFound => status(axum::http::StatusCode::NOT_FOUND, codes::CALENDAR_NOT_FOUND, e),
        CalendarsError::IsDefault => status(axum::http::StatusCode::CONFLICT, codes::CALENDAR_IS_DEFAULT, e),
        CalendarsError::Limit => status(axum::http::StatusCode::CONFLICT, codes::CALENDAR_LIMIT, e),
        CalendarsError::InvalidName => status(axum::http::StatusCode::BAD_REQUEST, codes::CALENDAR_NAME_INVALID, e),
        CalendarsError::InvalidColor | CalendarsError::Exists => AppError::BadRequest(e.to_string()),
        CalendarsError::Db(m) => AppError::InternalError(format!("Database error: {m}")),
    }
}

/// A refused sharing request as an API error. A calendar that is not shared
/// with the caller answers as one that does not exist.
fn share_error(e: ShareError) -> AppError {
    use crate::error::codes;
    use axum::http::StatusCode;
    let status = |status, code, message: &str| AppError::Status { status, code, message: message.to_string() };
    match e {
        ShareError::NotFound => status(StatusCode::NOT_FOUND, codes::CALENDAR_NOT_FOUND, "No such calendar"),
        ShareError::EventNotFound => AppError::NotFound("Event not found".to_string()),
        ShareError::ReadOnly => read_only(),
        ShareError::NotOrganizer => status(StatusCode::FORBIDDEN, codes::CALENDAR_NOT_ORGANIZER, "Only the organizer can change the time, guests or repetition of this event, or delete it"),
        ShareError::UserNotFound => status(StatusCode::NOT_FOUND, codes::CALENDAR_SHARE_USER_NOT_FOUND, "You cannot share with that address on this server"),
        ShareError::LookupLimit => status(StatusCode::TOO_MANY_REQUESTS, codes::CALENDAR_SHARE_LOOKUP_LIMIT, "Too many addresses that could not be shared with; wait a few minutes"),
        ShareError::SelfShare => status(StatusCode::BAD_REQUEST, codes::CALENDAR_SHARE_SELF, "That is you"),
        ShareError::MemberLimit => status(StatusCode::CONFLICT, codes::CALENDAR_SHARE_LIMIT, &format!("At most {} members per calendar", sharing::MAX_MEMBERS)),
        ShareError::ShareLimit => status(StatusCode::CONFLICT, codes::CALENDAR_SHARE_LIMIT, &format!("They already have {} calendars shared with them", sharing::MAX_SHARES_PER_MEMBER)),
        ShareError::CustomServer => status(StatusCode::FORBIDDEN, codes::CALENDAR_SHARING_CUSTOM_SERVER, "Sharing is only for accounts on this server's mail server"),
        ShareError::Invalid(m) => AppError::BadRequest(m),
        ShareError::Db(m) => AppError::InternalError(format!("Database error: {m}")),
    }
}

/// `GET /api/calendar/calendars`: the user's own calendars (the default
/// first, each with how many members it is shared with) and the calendars
/// other users share with them (`calendar::sharing`; *Unavailable* while
/// their owner is disabled).
pub async fn list_calendars(
    Extension(session): Extension<SessionState>,
    services: AppServices,
) -> Result<Response, AppError> {
    let own = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, |conn| Ok(db::calendars::list(conn)))
        .await
        .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
        .map_err(calendars_error)?;
    let env = sharing::Env::of(&services);
    let counts = sharing::member_counts(&env, &session.user_hash).await.map_err(share_error)?;
    let own: Vec<serde_json::Value> = own
        .into_iter()
        .map(|c| {
            let mut v = serde_json::to_value(&c).unwrap_or_default();
            v["members"] = serde_json::json!(counts.get(&c.uid).copied().unwrap_or(0));
            v
        })
        .collect();
    let shared = sharing::shared_with_me(&env, &session.user_hash).await.map_err(share_error)?;
    Ok(Json(serde_json::json!({ "own": own, "shared_with_me": shared })).into_response())
}

/// JSON body for `POST /api/calendar/calendars`.
#[derive(Deserialize)]
pub struct NewCalendar {
    pub name: String,
    #[serde(default = "default_calendar_color")]
    pub color: String,
}

fn default_calendar_color() -> String {
    "blue".to_string()
}

/// `POST /api/calendar/calendars`: a new calendar.
pub async fn create_calendar(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Json(body): Json<NewCalendar>,
) -> Result<Response, AppError> {
    let created = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
        prune_changes(conn);
        Ok(db::calendars::create(conn, &body.name, &body.color))
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
    .map_err(calendars_error)?;
    notify(&services, &session.user_hash, Some(created.id), None).await;
    Ok((axum::http::StatusCode::CREATED, Json(created)).into_response())
}

/// `PUT /api/calendar/calendars/{id}`: name, colour, default, position.
pub async fn update_calendar(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<i64>,
    Json(body): Json<db::calendars::CalendarChange>,
) -> Result<Response, AppError> {
    let updated = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| Ok(db::calendars::update(conn, id, &body)))
        .await
        .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
        .map_err(calendars_error)?;
    notify(&services, &session.user_hash, Some(updated.id), None).await;
    Ok(Json(updated).into_response())
}

/// `DELETE /api/calendar/calendars/{id}`: a calendar that is not the
/// default, with its events (the app asks first, naming how many and its
/// members). Its members go first (their access ends), then the events.
pub async fn delete_calendar(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let check = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| Ok(db::calendars::get(conn, id)))
        .await
        .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
        .map_err(calendars_error)?;
    match check {
        None => return Err(calendars_error(CalendarsError::NotFound)),
        Some(c) if c.is_default => return Err(calendars_error(CalendarsError::IsDefault)),
        Some(_) => {}
    }
    let env = sharing::Env::of(&services);
    sharing::calendar_deleted(&env, &services.event_bus, &session.user_hash, &session.email, id).await.map_err(share_error)?;
    let events = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| Ok(db::calendars::delete(conn, id)))
        .await
        .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?
        .map_err(calendars_error)?;
    sharing::changed(&env, &services.event_bus, &session.user_hash, &[], &[id]).await;
    Ok(Json(serde_json::json!({ "status": "deleted", "events": events })).into_response())
}

// ---------------------------------------------------------------------------
// Sharing own calendars (#170, `calendar::sharing`)
// ---------------------------------------------------------------------------

/// `GET /api/calendar/calendars/{id}/members`: who the owner shares a calendar with.
pub async fn calendar_members(Extension(session): Extension<SessionState>, services: AppServices, Path(id): Path<i64>) -> Result<Response, AppError> {
    let members = sharing::members(&sharing::Env::of(&services), &session.user_hash, id).await.map_err(share_error)?;
    Ok(Json(serde_json::json!({ "members": members })).into_response())
}

/// JSON body for `POST /api/calendar/calendars/{id}/members`.
#[derive(Deserialize)]
pub struct NewMember {
    pub login: String,
    #[serde(default = "default_role")]
    pub role: String,
}

fn default_role() -> String {
    "read".to_string()
}

/// JSON body for `PUT /api/calendar/calendars/{id}/members/{share}`.
#[derive(Deserialize)]
pub struct MemberRole {
    pub role: String,
}

fn role(s: &str) -> Result<sharing::Role, AppError> {
    sharing::Role::parse(s).filter(|r| r.offered()).ok_or_else(|| AppError::BadRequest("Not a role that can be given".to_string()))
}

/// `POST /api/calendar/calendars/{id}/members`: share a calendar with a
/// user of this server (`read` or `write`).
pub async fn add_calendar_member(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(id): Path<i64>,
    Json(body): Json<NewMember>,
) -> Result<Response, AppError> {
    let role = role(&body.role)?;
    let m = sharing::add_member(&sharing::Env::of(&services), &services.event_bus, &session.user_hash, &session.email, id, &body.login, role)
        .await
        .map_err(share_error)?;
    Ok((axum::http::StatusCode::CREATED, Json(m)).into_response())
}

/// `PUT /api/calendar/calendars/{id}/members/{share}`: another role.
pub async fn update_calendar_member(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path((id, share)): Path<(i64, String)>,
    Json(body): Json<MemberRole>,
) -> Result<Response, AppError> {
    let role = role(&body.role)?;
    let m = sharing::set_member_role(&sharing::Env::of(&services), &services.event_bus, &session.user_hash, &session.email, id, &share, role)
        .await
        .map_err(share_error)?;
    Ok(Json(m).into_response())
}

/// `DELETE /api/calendar/calendars/{id}/members/{share}`: the owner removes a member (at once).
pub async fn remove_calendar_member(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path((id, share)): Path<(i64, String)>,
) -> Result<Response, AppError> {
    sharing::remove_member_of(&sharing::Env::of(&services), &services.event_bus, &session.user_hash, &session.email, id, &share)
        .await
        .map_err(share_error)?;
    Ok(Json(serde_json::json!({ "status": "removed" })).into_response())
}

/// `GET /api/calendar/calendars/{id}/log`: the calendar's membership log (the owner's).
pub async fn calendar_share_log(Extension(session): Extension<SessionState>, services: AppServices, Path(id): Path<i64>) -> Result<Response, AppError> {
    let log = sharing::calendar_log(&sharing::Env::of(&services), &session.user_hash, id).await.map_err(share_error)?;
    Ok(Json(serde_json::json!({ "log": log })).into_response())
}

/// `PUT /api/calendar/shared/{share}`: the member's own colour and reminders
/// for a calendar shared with them.
pub async fn update_shared_calendar(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(share): Path<String>,
    Json(body): Json<sharing::ViewChange>,
) -> Result<Response, AppError> {
    let s = sharing::set_member_view(&sharing::Env::of(&services), &session.user_hash, &share, body).await.map_err(share_error)?;
    services
        .event_bus
        .publish(&session.user_hash, crate::realtime::events::MailEvent::CalendarChanged { calendars: vec![sharing::quick_key(&s.share.id)], removed: Vec::new() })
        .await;
    Ok(Json(serde_json::json!({ "share": s.share.id, "color": s.color(), "member_color": s.share.member_color, "reminder": s.share.member_reminder }))
        .into_response())
}

/// `DELETE /api/calendar/shared/{share}`: the member leaves a calendar shared with them.
pub async fn leave_shared_calendar(Extension(session): Extension<SessionState>, services: AppServices, Path(share): Path<String>) -> Result<Response, AppError> {
    sharing::leave_calendar(&sharing::Env::of(&services), &services.event_bus, &session.user_hash, &share).await.map_err(share_error)?;
    Ok(Json(serde_json::json!({ "status": "left" })).into_response())
}

// ---------------------------------------------------------------------------
// Settings handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/settings`
///
/// Get calendar settings.
pub async fn get_calendar_settings(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let settings = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::calendar::get_calendar_settings(conn)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(settings).into_response())
}

/// `PUT /api/calendar/settings`
///
/// Update calendar settings.
pub async fn update_calendar_settings(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<UpdateCalendarSettings>,
) -> Result<Response, AppError> {
    let settings = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::update_calendar_settings(conn, &body)
    })
    .await
    .map_err(|e| {
        if e.starts_with("Invalid ") {
            AppError::BadRequest(e).with_code(crate::error::codes::INVALID_SETTING).with_detail("week_starts_on")
        } else {
            AppError::InternalError(format!("Database error: {e}"))
        }
    })?;

    Ok(Json(settings).into_response())
}

// ---------------------------------------------------------------------------
// Meeting template handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/meeting-templates`
///
/// List all meeting templates.
pub async fn list_meeting_templates(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let templates = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::calendar::list_meeting_templates(conn)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(serde_json::json!({ "templates": templates })).into_response())
}

/// `POST /api/calendar/meeting-templates`
///
/// Create a new meeting template.
pub async fn create_meeting_template(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<CreateMeetingTemplateRequest>,
) -> Result<Response, AppError> {
    if body.name.trim().is_empty() {
        return Err(AppError::BadRequest("Name is required".to_string()));
    }
    if body.url_template.trim().is_empty() {
        return Err(AppError::BadRequest(
            "URL template is required".to_string(),
        ));
    }

    let template = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::create_meeting_template(conn, &body.name, &body.url_template, &body.icon)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok((axum::http::StatusCode::CREATED, Json(template)).into_response())
}

/// `DELETE /api/calendar/meeting-templates/{id}`
///
/// Delete a meeting template.
pub async fn delete_meeting_template(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let deleted = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::delete_meeting_template(conn, id)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    if deleted {
        Ok(Json(serde_json::json!({ "status": "deleted" })).into_response())
    } else {
        Err(AppError::NotFound(format!(
            "Meeting template '{id}' not found"
        )))
    }
}

/// `GET /api/calendar/events/{id}/details` — for a Google event: conference
/// (phone numbers, PIN), guests with their answers, attachments, the link to
/// it in Google Calendar, and the mail that carried its invitation.
pub async fn event_details(
    Extension(session): Extension<SessionState>,
    services: crate::routes::AppServices,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let pool = services.db_pool_manager.clone();
    let details = db::pool::with_user_db(&pool, &session.user_hash, {
        let id = id.clone();
        move |conn| crate::calendar::google::event_details(conn, &id)
    })
    .await
    .map_err(AppError::InternalError)?
    .ok_or_else(|| AppError::NotFound(format!("Event '{id}' not found")))?;

    let invitation = match details.ical_uid.clone() {
        Some(ical) => find_invitation(&services, &session, &ical, &details.summary).await,
        None => None,
    };
    let mut json = serde_json::to_value(&details).map_err(|e| AppError::InternalError(e.to_string()))?;
    json["invitation"] = match invitation {
        Some((folder, uid)) => serde_json::json!({ "folder": folder, "uid": uid }),
        None => serde_json::Value::Null,
    };
    Ok(Json(json).into_response())
}

/// The mail with this invitation: known from caching, or else looked for among
/// recent mail with the event's title in the subject (fetching at most a few).
async fn find_invitation(
    services: &crate::routes::AppServices,
    session: &SessionState,
    ical: &str,
    summary: &str,
) -> Option<(String, u32)> {
    let pool = services.db_pool_manager.clone();
    let known = {
        let ical = ical.to_string();
        db::pool::with_user_db(&pool, &session.user_hash, move |conn| crate::calendar::invite::find_invite_message(conn, &ical))
            .await
            .ok()
            .flatten()
    };
    if known.is_some() || summary.trim().is_empty() {
        return known;
    }
    let candidates: Vec<(String, u32)> = {
        let pattern = format!("%{}%", summary.replace(['%', '_'], ""));
        db::pool::with_user_db(&pool, &session.user_hash, move |conn| {
            conn.prepare(&format!(
                "SELECT folder, uid FROM messages
                 WHERE subject LIKE ?1 AND has_attachments = 1 AND {}
                 ORDER BY date_epoch DESC LIMIT 5",
                crate::folder_kind::sql_not_excluded(conn, "folder")
            ))
            .and_then(|mut st| st.query_map([pattern], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
            .map_err(|e| e.to_string())
        })
        .await
        .unwrap_or_default()
    };
    let creds = session.imap_creds();
    for (folder, uid) in candidates {
        let Ok(body) = services.imap_client.fetch_body(&creds, &folder, uid).await else { continue };
        let Some(found) = crate::calendar::invite::invite_uid(&body) else { continue };
        let (f, u, fu) = (folder.clone(), uid, found.clone());
        let _ = db::pool::with_user_db(&pool, &session.user_hash, move |conn| {
            crate::calendar::invite::record_invite_message(conn, &f, u, &fu)
        })
        .await;
        if found == ical {
            return Some((folder, uid));
        }
    }
    None
}

#[derive(serde::Deserialize)]
pub struct RespondBody {
    /// accepted, tentative or declined
    pub response: String,
}

/// `POST /api/calendar/events/{id}/respond` — answer an invitation: a Google
/// event's, or one in a CalDAV calendar (the user's PARTSTAT in their copy;
/// a server that does not schedule gets the REPLY to the organizer by mail).
pub async fn respond(
    Extension(session): Extension<SessionState>,
    services: crate::routes::AppServices,
    gate: Option<Extension<crate::routes::messages::invite::MailGate>>,
    Path(id): Path<String>,
    Json(body): Json<RespondBody>,
) -> Result<Response, AppError> {
    let (account_id, event_id) = match event_home(&services.db_pool_manager, &session.user_hash, &id).await? {
        EventHome::Graph => {
            graph_service()?.respond(&session.user_hash, &id, &body.response).await.map_err(caldav_refusal)?;
            return Ok(Json(serde_json::json!({ "status": "ok", "response": body.response, "via": "microsoft" })).into_response());
        }
        EventHome::CalDav => {
            let answer = match body.response.as_str() {
                "accepted" => crate::calendar::invite::PartStat::Accepted,
                "tentative" => crate::calendar::invite::PartStat::Tentative,
                "declined" => crate::calendar::invite::PartStat::Declined,
                _ => return Err(AppError::BadRequest("Unknown response".to_string())),
            };
            let me = my_addresses(&services.db_pool_manager, &session).await;
            let done = caldav_service()?.respond(&session.user_hash, &id, answer.as_str(), &me).await.map_err(caldav_refusal)?;
            let (via, organizer) = if done.scheduled {
                ("caldav", None)
            } else {
                let gate = gate.as_ref().map(|Extension(g)| g);
                let organizer = crate::routes::messages::invite::mail_reply(&services, &session, &done.ics, &done.attendee, answer, gate).await?;
                ("mail", Some(organizer))
            };
            return Ok(Json(serde_json::json!({ "status": "ok", "response": body.response, "via": via, "organizer": organizer })).into_response());
        }
        EventHome::Google { account_id, event_id } => (account_id, event_id),
        EventHome::Rave | EventHome::Shared => return Err(AppError::BadRequest("Only Google and CalDAV events can be answered here".to_string())),
    };
    let g = crate::calendar::google::global()
        .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
    g.respond(&services.db_pool_manager, &session.user_hash, account_id, &event_id, &body.response)
        .await
        .map_err(AppError::BadRequest)?;
    Ok(Json(serde_json::json!({ "status": "ok", "response": body.response, "via": "google" })).into_response())
}

/// This module's routes (`routes::registry`): signed in, with CSRF.
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::{Demo, Routes};
    use axum::http::Method;
    use axum::routing::{get, post, put, delete};

    Routes::new()
        .route(
            "/calendar/events",
            get(list_events_web).post(create_event),
        )
        .demo_capped(Method::POST, Demo::Write, "calendar_events", 150)
        .route(
            "/calendar/events/import-ics",
            post(import_ics),
        )
        .route(
            "/calendar/events/{id}",
            get(get_event_web)
                .put(update_event)
                .delete(delete_event),
        )
        .demo(Method::PUT, Demo::Write)
        .demo(Method::DELETE, Demo::Write)
        .route("/calendar/calendars", get(list_calendars).post(create_calendar))
        .demo_capped(Method::POST, Demo::Write, "calendars", 5)
        .route("/calendar/calendars/{id}", put(update_calendar).delete(delete_calendar))
        .demo(Method::PUT, Demo::Write)
        .demo(Method::DELETE, Demo::Write)
        // Sharing with other users: never in the demo (one visitor's calendar
        // in another's list).
        .route("/calendar/calendars/{id}/members", get(calendar_members).post(add_calendar_member))
        .demo_hidden()
        .route("/calendar/calendars/{id}/members/{share}", put(update_calendar_member).delete(remove_calendar_member))
        .route("/calendar/calendars/{id}/log", get(calendar_share_log))
        .demo_hidden()
        .route("/calendar/shared/{share}", put(update_shared_calendar).delete(leave_shared_calendar))
        .route("/calendar/events/{id}/details", get(event_details))
        .route("/calendar/events/{id}/respond", post(respond))
        .demo(Method::POST, Demo::Send)
        .route(
            "/calendar/settings",
            get(get_calendar_settings)
                .put(update_calendar_settings),
        )
        .demo(Method::PUT, Demo::Write)
        .route(
            "/calendar/meeting-templates",
            get(list_meeting_templates)
                .post(create_meeting_template),
        )
        .demo_capped(Method::POST, Demo::Write, "meeting_templates", 20)
        .route(
            "/calendar/meeting-templates/{id}",
            delete(delete_meeting_template),
        )
        .demo(Method::DELETE, Demo::Write)
        .authed()
}
