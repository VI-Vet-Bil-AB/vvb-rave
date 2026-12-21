//! Organising mail (`mail.organize`): moving, archiving, read/starred,
//! tags and snoozing.

use axum::extract::Path;
use axum::{Extension, Json};
use serde::Deserialize;
use serde_json::{Value, json};

use super::mailbox::{check_uids, fid, folders, require_folder, uids_schema};
use super::{ToolCtx, ToolDef, ToolError, ToolOutput, answer, user_db};
use crate::auth::app_tokens::SCOPE_MAIL_ORGANIZE;
use crate::db;
use crate::routes;

pub(super) const MOVE: ToolDef = ToolDef {
    name: "move",
    title: "Move messages",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Move messages to another folder (by name, as list_folders gives it).",
    schema: || uids_schema(json!({ "to_folder": { "type": "string", "description": "Destination folder name" } }), &["to_folder"]),
    run: run!(move_messages),
};

pub(super) const ARCHIVE: ToolDef = ToolDef {
    name: "archive",
    title: "Archive messages",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Move messages to the user's archive folder.",
    schema: || uids_schema(json!({}), &[]),
    run: run!(archive),
};

pub(super) const SET_FLAGS: ToolDef = ToolDef {
    name: "set_flags",
    title: "Mark read, unread or starred",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Mark messages read or unread, and/or starred or not.",
    schema: || {
        uids_schema(
            json!({
                "read": { "type": "boolean", "description": "true: read, false: unread; leave out to keep" },
                "starred": { "type": "boolean", "description": "true: starred, false: not; leave out to keep" }
            }),
            &[],
        )
    },
    run: run!(set_flags),
};

pub(super) const ADD_TAGS: ToolDef = ToolDef {
    name: "add_tags",
    title: "Tag messages",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Add existing tags (names as list_folders lists them) to messages.",
    schema: || uids_schema(json!({ "tags": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 10 } }), &["tags"]),
    run: run!(tags, true),
};

pub(super) const REMOVE_TAGS: ToolDef = ToolDef {
    name: "remove_tags",
    title: "Untag messages",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Remove tags from messages.",
    schema: || uids_schema(json!({ "tags": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 10 } }), &["tags"]),
    run: run!(tags, false),
};

pub(super) const SNOOZE: ToolDef = ToolDef {
    name: "snooze",
    title: "Snooze messages",
    scope: SCOPE_MAIL_ORGANIZE,
    needs_login: true,
    read_only: false,
    description: "Snooze conversations: they leave the folder and come back as unread at the given time.",
    schema: || {
        uids_schema(
            json!({ "until": { "type": "string", "description": "When they come back, RFC 3339 with offset, e.g. 2027-01-04T08:00:00+01:00" } }),
            &["until"],
        )
    },
    run: run!(snooze),
};

#[derive(Deserialize)]
struct MoveArgs {
    folder: String,
    uids: Vec<u32>,
    to_folder: String,
}

pub(super) async fn bulk_move(ctx: &ToolCtx, from: &str, to: &str, uids: Vec<u32>) -> Result<Value, ToolError> {
    let s = &ctx.services;
    let n = uids.len();
    let body = serde_json::from_value(json!({ "from_folder": fid(ctx, from), "to_folder": fid(ctx, to), "uids": uids }))
        .map_err(|e| ToolError::from(e.to_string()))?;
    answer(
        routes::messages::bulk_move_messages(
            Extension(ctx.session.clone()),
            Extension(s.config.clone()),
            Extension(s.imap_client.clone()),
            Extension(s.db_pool_manager.clone()),
            Extension(s.search_engine.clone()),
            Json(body),
        )
        .await,
    )
    .await?;
    Ok(json!({ "moved": n, "from": from, "to": to }))
}

async fn move_messages(ctx: &ToolCtx, a: MoveArgs) -> Result<ToolOutput, ToolError> {
    check_uids(&a.uids)?;
    if a.folder == a.to_folder {
        return Err("The messages are in that folder already".into());
    }
    require_folder(ctx, &a.to_folder).await?;
    let n = a.uids.len();
    let done = bulk_move(ctx, &a.folder, &a.to_folder, a.uids).await?;
    Ok(ToolOutput { text: done.to_string(), count: Some(n as i64), detail: None })
}

#[derive(Deserialize)]
struct UidsArgs {
    folder: String,
    uids: Vec<u32>,
}

async fn archive(ctx: &ToolCtx, a: UidsArgs) -> Result<ToolOutput, ToolError> {
    check_uids(&a.uids)?;
    let archive = crate::tag_jobs::find_archive(&folders(ctx).await?).ok_or_else(|| ToolError::from("The user has no archive folder"))?;
    if archive == a.folder {
        return Err("The messages are in the archive already".into());
    }
    let n = a.uids.len();
    let done = bulk_move(ctx, &a.folder, &archive, a.uids).await?;
    Ok(ToolOutput { text: done.to_string(), count: Some(n as i64), detail: None })
}

#[derive(Deserialize)]
struct FlagArgs {
    folder: String,
    uids: Vec<u32>,
    read: Option<bool>,
    starred: Option<bool>,
}

async fn set_flags(ctx: &ToolCtx, a: FlagArgs) -> Result<ToolOutput, ToolError> {
    check_uids(&a.uids)?;
    if a.read.is_none() && a.starred.is_none() {
        return Err("Give read and/or starred".into());
    }
    let s = &ctx.services;
    for (flag, add) in [("\\Seen", a.read), ("\\Flagged", a.starred)] {
        let Some(add) = add else { continue };
        let body = serde_json::from_value(json!({ "uids": a.uids, "flags": [flag], "add": add })).map_err(|e| ToolError::from(e.to_string()))?;
        answer(
            routes::messages::bulk_update_flags(
                Extension(ctx.session.clone()),
                Extension(s.imap_client.clone()),
                Extension(s.db_pool_manager.clone()),
                Path(fid(ctx, &a.folder)),
                Json(body),
            )
            .await,
        )
        .await?;
    }
    let n = a.uids.len();
    Ok(ToolOutput { text: json!({ "updated": n, "read": a.read, "starred": a.starred }).to_string(), count: Some(n as i64), detail: None })
}

#[derive(Deserialize)]
struct TagArgs {
    folder: String,
    uids: Vec<u32>,
    tags: Vec<String>,
}

async fn tags(ctx: &ToolCtx, a: TagArgs, add: bool) -> Result<ToolOutput, ToolError> {
    check_uids(&a.uids)?;
    if a.tags.is_empty() || a.tags.len() > 10 {
        return Err("Give one to ten tag names".into());
    }
    let all = user_db(ctx, db::tags::list_tags).await?;
    let mut ids = Vec::new();
    for name in &a.tags {
        match all.iter().find(|t| t.name.eq_ignore_ascii_case(name.trim())) {
            Some(t) => ids.push(t.id.clone()),
            None => {
                let names: Vec<&str> = all.iter().map(|t| t.name.as_str()).collect();
                return Err(format!("No tag named \"{name}\"; the tags are: {}", names.join(", ")).into());
            }
        }
    }
    let s = &ctx.services;
    for id in ids {
        if add {
            let messages: Vec<Value> = a.uids.iter().map(|uid| json!({ "uid": uid, "folder": fid(ctx, &a.folder) })).collect();
            let body = serde_json::from_value(json!({ "messages": messages })).map_err(|e| ToolError::from(e.to_string()))?;
            answer(
                routes::tags::bulk_tag_handler(
                    Extension(ctx.session.clone()),
                    Extension(s.config.clone()),
                    Extension(s.imap_client.clone()),
                    Extension(s.db_pool_manager.clone()),
                    Path(id),
                    Json(body),
                )
                .await,
            )
            .await?;
        } else {
            for uid in &a.uids {
                answer(
                    routes::tags::untag_message_handler(
                        Extension(ctx.session.clone()),
                        Extension(s.imap_client.clone()),
                        Extension(s.db_pool_manager.clone()),
                        Path((id.clone(), fid(ctx, &a.folder), *uid)),
                    )
                    .await,
                )
                .await?;
            }
        }
    }
    let n = a.uids.len();
    let verb = if add { "tagged" } else { "untagged" };
    Ok(ToolOutput { text: json!({ verb: n, "tags": a.tags }).to_string(), count: Some(n as i64), detail: None })
}

#[derive(Deserialize)]
struct SnoozeArgs {
    folder: String,
    uids: Vec<u32>,
    until: String,
}

async fn snooze(ctx: &ToolCtx, a: SnoozeArgs) -> Result<ToolOutput, ToolError> {
    check_uids(&a.uids)?;
    let s = &ctx.services;
    let body = serde_json::from_value(json!({ "folder_id": fid(ctx, &a.folder), "uids": a.uids, "until": a.until }))
        .map_err(|e| ToolError::from(e.to_string()))?;
    answer(
        routes::snooze::snooze_messages(
            Extension(ctx.session.clone()),
            Extension(s.imap_client.clone()),
            Extension(s.db_pool_manager.clone()),
            Extension(s.search_engine.clone()),
            Extension(s.event_bus.clone()),
            Json(body),
        )
        .await,
    )
    .await?;
    // Only what was asked: the handler's answer names the messages by their
    // Message-IDs, which come from mail.
    let n = a.uids.len();
    Ok(ToolOutput { text: json!({ "snoozed": n, "folder": a.folder, "until": a.until }).to_string(), count: Some(n as i64), detail: None })
}
