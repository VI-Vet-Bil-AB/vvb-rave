//! Which mail an agent's tools reach: the folders it sees and the
//! identities it writes as (shared mailboxes are left out of both), folder
//! names to the web's encrypted ids, the messages a call names, and reading
//! one message as the web does. The mail tools resolve folders, messages
//! and identities through here only.

use axum::Extension;
use axum::extract::Path;
use serde_json::{Value, json};

use super::{ToolCtx, ToolError, answer, user_db, MAX_UIDS};
use crate::db;
use crate::folder_cipher::{FolderCipher, FolderId};
use crate::routes;

pub(super) fn folder_uid_props() -> Value {
    json!({
        "folder": { "type": "string", "description": "Folder name as list_folders or search_mail gives it, e.g. INBOX" },
        "uid": { "type": "integer", "minimum": 1, "description": "The message's UID in that folder" }
    })
}

pub(super) fn uids_schema(extra: Value, required: &[&str]) -> Value {
    let mut props = json!({
        "folder": { "type": "string", "description": "Folder the messages are in (name as list_folders gives it)" },
        "uids": { "type": "array", "items": { "type": "integer", "minimum": 1 }, "minItems": 1, "maxItems": MAX_UIDS, "description": "Message UIDs in that folder" }
    });
    if let (Some(p), Some(e)) = (props.as_object_mut(), extra.as_object()) {
        p.extend(e.clone());
    }
    let mut req = vec!["folder", "uids"];
    req.extend_from_slice(required);
    json!({ "type": "object", "properties": props, "required": req })
}

pub(super) fn fid(ctx: &ToolCtx, folder: &str) -> FolderId {
    FolderCipher::new(&ctx.session.folder_key).encrypt(folder)
}

pub(super) fn check_uids(uids: &[u32]) -> Result<(), ToolError> {
    if uids.is_empty() {
        return Err("Give at least one uid".into());
    }
    if uids.len() > MAX_UIDS {
        return Err(format!("At most {MAX_UIDS} messages per call").into());
    }
    Ok(())
}

/// Whether an agent sees a folder: not a shared mailbox's (they are other
/// people's mail too; an opt-in per token may come later).
pub(super) fn sees_folder(name: &str) -> bool {
    !crate::shared_mailbox::is_shared(name)
}

/// Whether an agent may write as an identity: the user's own, not a shared
/// mailbox's (see [`sees_folder`]).
pub(super) fn own_identity(identity: &db::identities::Identity) -> bool {
    identity.shared_mailbox_id.is_none()
}

/// An identity an agent may write as: the user's own, never a shared
/// mailbox's (those are for the members themselves).
pub(super) async fn personal_identity(ctx: &ToolCtx, id: Option<i64>) -> Result<(), ToolError> {
    let Some(id) = id else { return Ok(()) };
    match user_db(ctx, move |c| db::identities::get_identity(c, id)).await? {
        Some(i) if own_identity(&i) => Ok(()),
        Some(_) => Err("That address is a shared mailbox's; AI agents cannot write as it. list_accounts gives the user's own addresses.".into()),
        None => Err("No identity with that id; list_accounts gives the ids".into()),
    }
}

/// The user's folders an agent sees ([`sees_folder`]).
pub(super) async fn folders(ctx: &ToolCtx) -> Result<Vec<db::folders::CachedFolder>, ToolError> {
    let mut all = user_db(ctx, db::folders::get_all_folders).await?;
    all.retain(|f| sees_folder(&f.name));
    Ok(all)
}

pub(super) async fn require_folder(ctx: &ToolCtx, name: &str) -> Result<(), ToolError> {
    if folders(ctx).await?.iter().any(|f| f.name == name) {
        Ok(())
    } else {
        Err(format!("No folder named \"{name}\"; list_folders gives the names").into())
    }
}

/// The message as `GET /api/messages/{folder}/{uid}` answers it.
pub(super) async fn message_detail(ctx: &ToolCtx, folder: &str, uid: u32) -> Result<Value, ToolError> {
    let s = &ctx.services;
    answer(
        routes::messages::get_message(
            Extension(ctx.session.clone()),
            Extension(s.config.clone()),
            Extension(s.imap_client.clone()),
            Extension(s.search_engine.clone()),
            Extension(s.db_pool_manager.clone()),
            None,
            Path((fid(ctx, folder), uid)),
        )
        .await,
    )
    .await
}

/// The name of the user's Drafts folder.
pub(super) async fn drafts_folder(ctx: &ToolCtx) -> Result<String, ToolError> {
    user_db(ctx, |c| Ok(db::folders::find_folder_by_attribute(c, "\\Drafts")?.unwrap_or_else(|| "Drafts".into()))).await
}
