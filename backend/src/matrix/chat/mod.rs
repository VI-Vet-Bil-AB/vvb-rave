//! The user's chats (feature `matrix`), for the chat routes
//! (`crate::routes::chat*`) and the agents' chat tools
//! (`crate::mcp::tools::chat`): opening a joined room, the room list, a
//! room's timeline, [`search`], [`send`] and [`direct`] chats.

pub mod direct;
pub mod render;
pub mod search;
pub mod send;
pub mod timeline;

use std::sync::Arc;

use matrix_sdk::ruma::RoomId;
use matrix_sdk::{Client, Room};
use serde_json::{json, Value};

use crate::error::AppError;
use crate::matrix::bridges::LoginError;
use crate::matrix::{self, Account, MatrixManager, UserClient};

/// The chat manager; 503 when chat is not set up.
pub(crate) fn manager() -> Result<&'static std::sync::Arc<MatrixManager>, AppError> {
    matrix::global().ok_or_else(|| AppError::ServiceUnavailable("Chat is not set up".to_string()))
}

/// The joined room `id` among the user's accounts, with its account's client.
pub(crate) async fn joined(user: &str, id: &str) -> Result<(Arc<UserClient>, Room), AppError> {
    let rid = room_id(id)?;
    let clients = manager()?.all(user).await;
    if clients.is_empty() {
        return Err(AppError::NotFound("Matrix is not connected".to_string()));
    }
    for c in clients {
        if let Ok(room) = joined_room(&c.client, rid.as_str()) {
            matrix::timing::note(&c.client, c.account, Some(rid.as_str()));
            return Ok((c, room));
        }
    }
    Err(AppError::NotFound("No such chat".to_string()))
}

/// A room ID as given; 400 when it is not one.
pub(crate) fn room_id(id: &str) -> Result<&RoomId, AppError> {
    <&RoomId>::try_from(id).map_err(|_| AppError::BadRequest("bad room id".to_string()))
}

/// A room the user has joined; 404 for one unknown, invited or left.
pub(crate) fn joined_room(client: &Client, id: &str) -> Result<Room, AppError> {
    client
        .get_room(room_id(id)?)
        .filter(|r| r.state() == matrix_sdk::RoomState::Joined)
        .ok_or_else(|| AppError::NotFound("No such chat".to_string()))
}

/// Joined rooms of all the user's accounts, newest first, and the invites:
/// `{rooms, invites, invite_list, bridge_rooms}` (`GET /api/chat/rooms`,
/// the agents' `chat_list_rooms`).
pub async fn rooms(user: &str) -> Result<Value, AppError> {
    let clients = manager()?.all(user).await;
    if clients.is_empty() {
        return Err(AppError::NotFound("Matrix is not connected".to_string()));
    }
    let (mut rooms, mut invite_list) = (Vec::new(), Vec::new());
    for c in &clients {
        let Some(identity) = c.client.user_id() else { continue };
        // The external account's homeserver is the one a slow list waits on.
        if c.account == Account::External || clients.len() == 1 {
            matrix::timing::note(&c.client, c.account, None);
        }
        // When visibility is unavailable, skip this account rather than
        // showing a removed conversation from its cached summary.
        let histories = match matrix::timing::phase("history", crate::matrix::history::rooms(user, &c.client, None)).await {
            Ok(histories) => histories,
            Err(error) => {
                tracing::warn!(%error, "Chat: could not read account visibility");
                continue;
            }
        };
        // Shared task boards are in Tasks, not here.
        let joined: Vec<Room> = c.client.joined_rooms().into_iter().filter(|r| !crate::matrix::boards::is_board(r)).collect();
        let hidden = matrix::timing::phase("db", crate::matrix::index::removed_or_empty(user, &c.client)).await;
        let summaries = matrix::timing::phase(
            if c.account == Account::External { "summaries_external" } else { "summaries_main" },
            futures::future::join_all(joined.iter().map(|r| c.meta.summary(user, r, histories.get(r.room_id().as_str())))),
        )
        .await;
        let summaries = match matrix::timing::phase("db", crate::matrix::history::observe(user, identity.to_string(), c.account.as_str(), summaries)).await {
            Ok(summaries) => summaries,
            Err(error) => {
                tracing::warn!(%error, "Chat: could not record account metadata");
                continue;
            }
        };
        for mut summary in summaries {
            if hidden.contains(&(summary["id"].as_str().unwrap_or_default().into(), summary["last"]["event_id"].as_str().unwrap_or_default().into())) {
                summary["last"] = Value::Null;
            }
            rooms.push(summary);
        }
        for r in c.client.invited_rooms().into_iter().filter(|r| !crate::matrix::boards::is_board(r)) {
            invite_list.push(matrix::timing::phase("invites", invite_json(c, &r)).await);
        }
    }
    rooms.sort_by_key(|r| std::cmp::Reverse(r["ts"].as_u64().unwrap_or(0)));
    // Status updates (WhatsApp's status broadcast) only when the user shows them (#152).
    if !manager()?.shows_status_updates(user).await {
        rooms.retain(|r| r["status_broadcast"] != true);
    }
    // The bridges' management rooms (their bots' notices) are not chats.
    let (bridge_rooms, rooms): (Vec<_>, Vec<_>) = rooms.into_iter().partition(|r| r["bridge_room"].is_string());
    Ok(json!({ "rooms": rooms, "invites": invite_list.len(), "invite_list": invite_list, "bridge_rooms": bridge_rooms }))
}

/// An invite as `/rooms` lists it.
async fn invite_json(c: &UserClient, room: &Room) -> Value {
    let details = room.invite_details().await.ok();
    let inviter = details.as_ref().and_then(|d| d.inviter.as_ref());
    let inviter_id = inviter.map(|m| m.user_id().to_string());
    let homeserver = match c.account {
        Account::External => c.client.user_id().map(|u| u.server_name().to_string()),
        Account::Main => None,
    };
    json!({
        "id": room.room_id().as_str(),
        "name": c.meta.room_name(room).await,
        "inviter": inviter_id,
        "inviter_name": inviter.and_then(|m| m.display_name().map(str::to_string)),
        "direct": room.is_direct().await.unwrap_or(false),
        "account": c.account,
        "homeserver": homeserver,
        "network": c.meta.network(room).await,
    })
}

/// A bridge refused a login step or could not be reached.
pub(crate) const CHAT_BRIDGE_FAILED: &str = "CHAT_BRIDGE_FAILED";

/// A bridge login step or provisioning call that failed, as an API error.
pub(crate) fn login_error(e: LoginError) -> AppError {
    match e {
        LoginError::UnknownBridge => AppError::NotFound("No such bridge".to_string()),
        LoginError::NoLogin => AppError::NotFound("No such login in progress".to_string()),
        LoginError::WrongStep => AppError::BadRequest("This login step takes no input".to_string()),
        // The bridge's own errcode goes along as the detail, so the browser
        // can put its own text on the ones it knows.
        LoginError::Bridge(p) if p.is_client_error() => {
            let refused = AppError::Status { status: axum::http::StatusCode::BAD_REQUEST, code: CHAT_BRIDGE_FAILED, message: p.message };
            match p.errcode {
                Some(errcode) => refused.with_code(CHAT_BRIDGE_FAILED).with_detail(errcode),
                None => refused,
            }
        }
        LoginError::Bridge(p) => {
            tracing::warn!(error = %p, "Bridge call failed");
            AppError::Status { status: axum::http::StatusCode::BAD_GATEWAY, code: CHAT_BRIDGE_FAILED, message: p.message }
        }
    }
}

/// Most messages `back` asks for.
const MAX_BACK: usize = 2000;

/// The loaded timeline of the joined room `id` with at least `back`
/// messages (at most [`MAX_BACK`]), or the room's start: see
/// [`timeline::open`].
pub async fn timeline(user: &str, id: &str, back: u16) -> Result<Value, AppError> {
    let (c, room) = joined(user, id).await?;
    let want = usize::from(back).min(MAX_BACK);
    timeline::open(user, c, room, want).await
}

/// The people in a typing event to show: not the user (`own`: the user or
/// one of their network accounts), in the order the homeserver gave, each
/// once.
pub fn typing_users<'a>(ids: impl IntoIterator<Item = &'a str>, own: impl Fn(&str) -> bool) -> Vec<&'a str> {
    let mut out: Vec<&str> = Vec::new();
    for id in ids {
        if !own(id) && !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// Which chat a user is offered: `internal` (this server's homeserver),
/// `external` (their own Matrix account may be connected, or one still is),
/// or none: then the web app shows no chat at all.
pub(crate) fn chat_mode(internal: bool, external_allowed: bool, external_connected: bool) -> Option<&'static str> {
    if internal {
        Some("internal")
    } else if external_allowed || external_connected {
        Some("external")
    } else {
        None
    }
}

/// Whether chat is offered to the user (see [`chat_mode`]); agent tokens
/// with chat scopes are made only then.
pub(crate) async fn chat_available(user: &str) -> bool {
    let Some(m) = matrix::global() else { return false };
    let connected = m.get_account(user, Account::External).await.is_some();
    chat_mode(m.internal().is_some(), m.ext.enabled, connected).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    #[tokio::test]
    async fn unknown_rooms_are_not_found() {
        // Never contacted: no room is known.
        let client = Client::builder().homeserver_url("http://127.0.0.1:9").build().await.unwrap();
        assert!(matches!(joined_room(&client, "!nope:chat.example.com"), Err(AppError::NotFound(_))));
        assert!(matches!(joined_room(&client, "not a room"), Err(AppError::BadRequest(_))));
        let resp = joined_room(&client, "!nope:chat.example.com").err().unwrap().into_response();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn typing_users_leave_out_the_user_and_repeats() {
        let own = |id: &str| id == "@me:example.org" || id == "@whatsapp_46700000000:example.org";
        assert_eq!(
            typing_users(["@a:example.org", "@me:example.org", "@b:example.org", "@a:example.org", "@whatsapp_46700000000:example.org"], own),
            vec!["@a:example.org", "@b:example.org"]
        );
        assert!(typing_users([], own).is_empty(), "nobody typing");
        assert!(typing_users(["@me:example.org"], own).is_empty(), "only the user");
    }
}
