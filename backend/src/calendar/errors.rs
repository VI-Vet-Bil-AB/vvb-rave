//! The calendar features' refusals as API errors: the same for the web's
//! routes (`routes::calendar` and the others) and the features they share
//! with AI agents (`calendar::events`, `contacts::write`).

use std::sync::Arc;

use crate::calendar::sharing::{self, ShareError};
use crate::db::calendars::CalendarsError;
use crate::error::AppError;

/// A read-only calendar's refusal as an API error.
pub fn read_only() -> AppError {
    AppError::Status {
        status: axum::http::StatusCode::FORBIDDEN,
        code: crate::calendar::subscriptions::api_codes::READ_ONLY,
        message: "This calendar is read-only".to_string(),
    }
}

/// CalDAV accounts (not in demo mode, where every `cal:` event is read-only).
pub fn caldav_service() -> Result<&'static Arc<crate::calendar::caldav_accounts::CalDavAccounts>, AppError> {
    crate::calendar::caldav_accounts::global().ok_or_else(read_only)
}

/// A CalDAV write that did not happen, as an API error.
pub fn caldav_refusal(e: crate::calendar::caldav_accounts::edit::EditError) -> AppError {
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

/// A refused change to the user's calendars as an API error.
pub fn calendars_error(e: CalendarsError) -> AppError {
    use crate::error::codes;
    let status = |status, code, e: CalendarsError| AppError::Status { status, code, message: e.to_string() };
    match e {
        CalendarsError::NotFound => status(axum::http::StatusCode::NOT_FOUND, codes::CALENDAR_NOT_FOUND, e),
        CalendarsError::IsDefault => status(axum::http::StatusCode::CONFLICT, codes::CALENDAR_IS_DEFAULT, e),
        CalendarsError::Limit => status(axum::http::StatusCode::CONFLICT, codes::CALENDAR_LIMIT, e),
        CalendarsError::InvalidName => status(axum::http::StatusCode::BAD_REQUEST, codes::CALENDAR_NAME_INVALID, e),
        CalendarsError::InvalidColor | CalendarsError::Exists => AppError::BadRequest(e.to_string()),
        CalendarsError::InvalidOrganizer => status(axum::http::StatusCode::BAD_REQUEST, codes::CALENDAR_ORGANIZER_INVALID, e),
        CalendarsError::Db(m) => AppError::InternalError(format!("Database error: {m}")),
    }
}

/// A refused sharing request as an API error. A calendar that is not shared
/// with the caller answers as one that does not exist.
pub fn share_error(e: ShareError) -> AppError {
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
