use std::collections::HashSet;
use std::sync::Arc;

use axum::extract::{Path, Query};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;

use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::db;
use crate::db::filters::{FilterRule, MessageContext};
use crate::error::AppError;
use crate::filters::{
    CreateBody, JUNK_SENDERS_RULE, UpdateBody, Writer, current_rules, invalid_filter, open_script, push_sieve_async, save_script,
    sieve_rules_with_tag_ids,
};
use crate::sieve::server_mode;
use crate::imap::client::{ImapClient, ImapCredentials};
use crate::mail_transport::MailTransport;
use crate::smtp::client::{SendableMessage, SmtpClient, SmtpCredentials};
use crate::smtp::types::FILTER_FORWARD_HEADER;

/// Owned copy of `MessageContext`'s fields, used to carry a message's
/// filter-matching context into a `with_user_db` closure (which must be
/// `'static`, so it can't hold borrows into the message list).
struct OwnedMessageContext {
    from_address: String,
    from_name: String,
    to_addresses: String,
    cc_addresses: String,
    subject: String,
    body_snippet: String,
    size: u32,
    has_attachments: bool,
    is_reply: bool,
    marked_spam: bool,
}

/// Whether a filter's "forward" action may forward a message (mail loops):
/// never in DEMO_MODE (its sink delivers to the demo's own inbox), never a
/// message from the account's own address or one of its identities (a
/// forward to oneself would come back and match again), and never one that
/// carries [`FILTER_FORWARD_HEADER`] (a filter forwarded it already, here or
/// on another Rave). Loads what it needs on first use.
pub(crate) struct ForwardGuard<'a> {
    demo: bool,
    login: &'a str,
    user_hash: &'a str,
    own: Option<Vec<String>>,
    forwarded: Option<HashSet<u32>>,
}

impl<'a> ForwardGuard<'a> {
    pub(crate) fn new(config: &AppConfig, login: &'a str, user_hash: &'a str) -> Self {
        Self { demo: config.demo.mode, login, user_hash, own: None, forwarded: None }
    }

    /// Whether the INBOX message `uid` from `from` may be forwarded.
    pub(crate) async fn allows(
        &mut self,
        db_pool_manager: &db::pool::DbPoolManager,
        imap_client: &dyn ImapClient,
        creds: &ImapCredentials,
        uid: u32,
        from: &str,
    ) -> bool {
        if self.demo {
            return false;
        }
        if self.own.is_none() {
            let identities = db::pool::with_user_db(db_pool_manager, self.user_hash, db::identities::list_identities).await;
            let mut own: Vec<String> = identities.unwrap_or_default().into_iter().map(|i| i.email.to_ascii_lowercase()).collect();
            own.push(self.login.to_ascii_lowercase());
            self.own = Some(own);
        }
        if own_address(from, self.own.as_deref().unwrap_or_default()) {
            return false;
        }
        if self.forwarded.is_none() {
            // An IMAP error counts as "forwarded": better a missed forward than a loop.
            match imap_client.find_uids_by_header(creds, "INBOX", FILTER_FORWARD_HEADER, "yes").await {
                Ok(uids) => self.forwarded = Some(uids.into_iter().collect()),
                Err(e) => {
                    tracing::warn!(error = %e, "filter forward: could not check for earlier forwards");
                    return false;
                }
            }
        }
        !self.forwarded.as_ref().is_some_and(|f| f.contains(&uid))
    }
}

/// Whether `from` (an address, perhaps with a display name) is one of `own`
/// (lower case), or empty.
fn own_address(from: &str, own: &[String]) -> bool {
    let addr = from.rsplit_once('<').map(|(_, a)| a.trim_end_matches('>')).unwrap_or(from).trim().to_ascii_lowercase();
    addr.is_empty() || own.contains(&addr)
}

/// The message a filter's "forward" action sends: the original's sender,
/// subject and snippet, marked with [`FILTER_FORWARD_HEADER`].
pub(crate) fn forward_message(login: &str, to: &str, msg: &db::messages::CachedMessage) -> SendableMessage {
    SendableMessage {
        from: login.to_string(),
        to: vec![to.to_string()],
        cc: vec![],
        bcc: vec![],
        subject: format!("Fwd: {}", msg.subject),
        text_body: format!(
            "---------- Forwarded message ----------\nFrom: {}\nSubject: {}\n\n{}",
            msg.from_address, msg.subject, msg.snippet
        ),
        html_body: None,
        in_reply_to: None,
        reply_to: None,
        references: None,
        attachments: vec![],
        auto_submitted: false,
        filter_forward: true,
        pgp: None,
        calendar: None,
    }
}

/// `DELETE /api/filters/{id}?version=`: see [`UpdateBody::version`].
#[derive(Deserialize, Default)]
pub struct DeleteQuery {
    #[serde(default)]
    pub version: Option<String>,
}

/// The rules, where they live (`source`), whether Rave's own rules are
/// handed to the mail server's Sieve too (`sieve_push`, see
/// [`crate::sieve::pushes_filters`]), and whether fetched mail is scanned
/// for spam (`spam_scan`: the editor offers "Marked as spam").
fn rules_response(rules: Vec<FilterRule>, config: &AppConfig, session: &SessionState) -> Response {
    Json(serde_json::json!({
        "rules": rules,
        "source": if server_mode(config) { "sieve" } else { "local" },
        "sieve_push": crate::sieve::pushes_filters(config, &session.imap_endpoint()),
        "spam_scan": crate::fetch::global().is_some_and(|f| f.spam_scan.is_some()),
    }))
    .into_response()
}

/// `GET /api/filters`
pub async fn list_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let rules = current_rules(&config, &session, &db_pool_manager).await?;
    Ok(rules_response(rules, &config, &session))
}

/// `POST /api/filters`
pub async fn create_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<CreateBody>,
) -> Result<Response, AppError> {
    let rule = crate::filters::create_filter(&session, &config, &db_pool_manager, body, Writer::User).await?;
    db_pool_manager.stats().bump(&session.user_hash, crate::internal_stats::Key::FiltersCreated);
    Ok(Json(rule).into_response())
}

/// `PUT /api/filters/{id}`
pub async fn update_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
    Json(body): Json<UpdateBody>,
) -> Result<Response, AppError> {
    let rule = crate::filters::update_filter(&session, &config, &db_pool_manager, id, body, Writer::User).await?;
    Ok(Json(rule).into_response())
}

/// `DELETE /api/filters/{id}`
pub async fn delete_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteQuery>,
) -> Result<Response, AppError> {
    crate::filters::delete_filter(&session, &config, &db_pool_manager, id, q.version, Writer::User).await?;
    Ok(Json(serde_json::json!({ "status": "ok" })).into_response())
}

#[derive(Deserialize)]
pub struct ReorderBody {
    /// Ordered list of filter rule IDs. Rules are assigned priority 0, 1, 2, ... in this order.
    pub ids: Vec<String>,
}

/// `PUT /api/filters/reorder`
pub async fn reorder_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<ReorderBody>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let mut s = open_script(&config, &session).await?;
        s.script.reorder(&body.ids).map_err(AppError::BadRequest)?;
        let rules = s.script.rules();
        save_script(s).await?;
        let rules = sieve_rules_with_tag_ids(&db_pool_manager, &session.user_hash, rules).await?;
        return Ok(rules_response(rules, &config, &session));
    }
    let rules = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::filters::reorder_filters(conn, &body.ids)?;
        db::filters::list_filters(conn)
    })
    .await
    .map_err(AppError::InternalError)?;
    push_sieve_async(&config, &session, &db_pool_manager, rules.clone()).await;
    Ok(rules_response(rules, &config, &session))
}

#[derive(Deserialize)]
pub struct JunkSenderBody {
    pub address: String,
    /// true: always file mail from this sender as junk; false: stop doing so.
    pub blocked: bool,
}

/// `POST /api/filters/junk-sender`
///
/// Server-side Sieve mode: add or remove `address` in the "Spam senders" rule, which
/// files mail from its senders into the Junk folder and is kept first in the script.
pub async fn junk_sender_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<JunkSenderBody>,
) -> Result<Response, AppError> {
    if !server_mode(&config) {
        return Err(AppError::BadRequest("Blocking senders needs server-side Sieve (SIEVE_SCRIPT)".to_string())
            .with_code(crate::error::codes::SIEVE_NOT_CONFIGURED));
    }
    let junk_folder = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        Ok(db::folders::find_folder_by_attribute(conn, "\\Junk").ok().flatten())
    })
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Spam".to_string());

    let mut s = open_script(&config, &session).await?;
    let changed = s
        .script
        .set_sender_blocked(JUNK_SENDERS_RULE, &body.address, &junk_folder, body.blocked)
        .map_err(invalid_filter)?;
    if changed {
        save_script(s).await?;
    } else {
        s.close().await;
    }
    Ok(Json(serde_json::json!({ "changed": changed, "rule": JUNK_SENDERS_RULE })).into_response())
}

/// `POST /api/filters/apply`
///
/// Runs all enabled filter rules against every message currently cached in INBOX.
/// Useful after creating or editing rules to apply them retroactively.
/// Returns the number of messages that matched at least one rule.
pub async fn apply_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(transport): Extension<Arc<MailTransport>>,
    Extension(smtp_client): Extension<Arc<dyn SmtpClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let messages = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::messages::list_messages_in_folder(conn, "INBOX")
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Failed to list messages: {e}")))?;

    let creds = session.imap_creds();

    let smtp_creds_opt: Option<SmtpCredentials> = transport
        .smtp_login(
            &config,
            &session.imap_endpoint(),
            Some(&session.smtp_endpoint()),
            &session.email,
            &session.password,
        )
        .await?;

    let server_rules: Option<Vec<FilterRule>> = if server_mode(&config) {
        let s = open_script(&config, &session).await?;
        let rules = s.script.rules();
        s.close().await;
        Some(sieve_rules_with_tag_ids(&db_pool_manager, &session.user_hash, rules).await?)
    } else {
        None
    };

    // "Marked as spam" reads a header the cache does not keep: asked of the
    // server once for the whole inbox's cached messages.
    let uses_spam_mark = match &server_rules {
        Some(rules) => db::filters::uses_marked_spam(rules),
        None => {
            let rules = db::pool::with_user_db(&db_pool_manager, &session.user_hash, db::filters::list_filters).await.unwrap_or_default();
            db::filters::uses_marked_spam(&rules)
        }
    };
    let spam_marked = if uses_spam_mark {
        let uids: Vec<u32> = messages.iter().map(|m| m.uid).collect();
        crate::realtime::idle::marked_spam_uids(imap_client.as_ref(), &creds, "INBOX", &uids).await
    } else {
        HashSet::new()
    };

    let mut applied = 0u32;
    let mut moved = 0u64;
    let mut errors: Vec<String> = Vec::new();
    let mut forward_guard = ForwardGuard::new(&config, &session.email, &session.user_hash);

    'msg: for msg in &messages {
        let owned_ctx = OwnedMessageContext {
            from_address: msg.from_address.clone(),
            from_name: msg.from_name.clone(),
            to_addresses: msg.to_addresses.clone(),
            cc_addresses: msg.cc_addresses.clone(),
            subject: msg.subject.clone(),
            body_snippet: msg.snippet.clone(),
            size: msg.size,
            has_attachments: msg.has_attachments,
            is_reply: msg.in_reply_to.is_some(),
            marked_spam: spam_marked.contains(&msg.uid),
        };
        let server_rules = server_rules.clone();
        let matched = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
            let ctx = MessageContext {
                from_address: &owned_ctx.from_address,
                from_name: &owned_ctx.from_name,
                to_addresses: &owned_ctx.to_addresses,
                cc_addresses: &owned_ctx.cc_addresses,
                subject: &owned_ctx.subject,
                body_snippet: &owned_ctx.body_snippet,
                size: owned_ctx.size,
                has_attachments: owned_ctx.has_attachments,
                is_reply: owned_ctx.is_reply,
                marked_spam: owned_ctx.marked_spam,
            };
            match server_rules {
                Some(rules) => Ok(db::filters::matching_rules_in(rules, &ctx)),
                None => db::filters::matching_rules(conn, &ctx),
            }
        })
        .await;
        let matched = match matched {
            Ok(m) => m,
            Err(e) => { errors.push(format!("uid {}: {e}", msg.uid)); continue; }
        };

        if matched.is_empty() {
            continue;
        }
        applied += 1;

        for rule in matched {
            for action in &rule.actions {
                match action.action_type.as_str() {
                    "mark_read" => {
                        match imap_client.add_flags(&creds, "INBOX", msg.uid, &["\\Seen"]).await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::update_message_flags(conn, "INBOX", uid, "\\Seen")
                                }).await;
                            }
                            Err(e) => errors.push(format!("uid {} mark_read: {e}", msg.uid)),
                        }
                    }
                    "mark_starred" => {
                        match imap_client.add_flags(&creds, "INBOX", msg.uid, &["\\Flagged"]).await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::update_message_flags(conn, "INBOX", uid, "\\Flagged")
                                }).await;
                            }
                            Err(e) => errors.push(format!("uid {} mark_starred: {e}", msg.uid)),
                        }
                    }
                    "move" => {
                        if let Some(ref target) = action.action_value {
                            match imap_client.move_message(&creds, "INBOX", msg.uid, target).await {
                                Ok(_) => {
                                    let uid = msg.uid;
                                    let user = session.user_hash.clone();
                                    let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                        // Run by hand on mail already there: no new mail where it goes.
                                        crate::webhooks::note_left(conn, &user, "INBOX", &[uid]);
                                        db::messages::delete_message(conn, "INBOX", uid)
                                    }).await;
                                    moved += 1;
                                    continue 'msg;
                                }
                                Err(e) => errors.push(format!("uid {} move: {e}", msg.uid)),
                            }
                        }
                    }
                    "delete" => {
                        match imap_client.move_message(&creds, "INBOX", msg.uid, "Trash").await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::delete_message(conn, "INBOX", uid)
                                }).await;
                                moved += 1;
                                continue 'msg;
                            }
                            Err(e) => errors.push(format!("uid {} delete: {e}", msg.uid)),
                        }
                    }
                    "tag" => {
                        if let Some(ref tag_id) = action.action_value {
                            let tag_id = tag_id.clone();
                            let tag = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                db::tags::get_tag(conn, &tag_id)
                            }).await;
                            let ctx = crate::tags::TagCtx {
                                imap_client: imap_client.as_ref(),
                                creds: &creds,
                                db_pool_manager: &db_pool_manager,
                                user_hash: &session.user_hash,
                            };
                            let result = match tag {
                                Ok(Some(tag)) => crate::tags::set_tag_on_messages(ctx, &tag, "INBOX", vec![msg.uid], true).await.map(|_| ()),
                                Ok(None) => Ok(()),
                                Err(e) => Err(e),
                            };
                            if let Err(e) = result {
                                errors.push(format!("uid {} tag: {e}", msg.uid));
                            }
                        }
                    }
                    "forward" => {
                        if let (Some(forward_to), Some(smtp_creds)) = (&action.action_value, &smtp_creds_opt) {
                            if !forward_guard.allows(&db_pool_manager, imap_client.as_ref(), &creds, msg.uid, &msg.from_address).await {
                                errors.push(format!("uid {} forward: not forwarded (own address, already forwarded, or demo)", msg.uid));
                                continue;
                            }
                            let fwd = forward_message(&session.email, forward_to, msg);
                            if let Err(e) = smtp_client.send_message(smtp_creds, &fwd).await {
                                errors.push(format!("uid {} forward: {e}", msg.uid));
                            }
                        }
                    }
                    _ => {}
                }
            }
            if rule.stop_processing {
                break;
            }
        }
    }

    db_pool_manager.stats().add(&session.user_hash, crate::internal_stats::Key::FilterMoved, moved);
    Ok(Json(serde_json::json!({ "applied": applied, "errors": errors })).into_response())
}


/// This module's routes (`routes::registry`): signed in, with CSRF.
pub(crate) fn routes() -> crate::routes::Routes {
    use crate::routes::{Demo, Routes};
    use axum::http::Method;
    use axum::routing::{get, post, put};

    Routes::new()
        .route("/filters", get(list_filters_handler).post(create_filter_handler))
        .demo_capped(Method::POST, Demo::Write, "filter_rules", 20)
        .route("/filters/reorder", put(reorder_filters_handler))
        .demo(Method::PUT, Demo::Write)
        .route("/filters/apply", post(apply_filters_handler))
        .demo(Method::POST, Demo::Write)
        .route("/filters/junk-sender", post(junk_sender_handler))
        .demo(Method::POST, Demo::Write)
        .route("/filters/{id}", put(update_filter_handler).delete(delete_filter_handler))
        .demo(Method::PUT, Demo::Write)
        .demo(Method::DELETE, Demo::Write)
        .authed()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_addresses_are_recognised() {
        let own = vec!["alex@example.com".to_string(), "info@example.org".to_string()];
        assert!(own_address("alex@example.com", &own));
        assert!(own_address("Alex Morgan <ALEX@example.com>", &own));
        assert!(own_address("info@example.org", &own));
        assert!(own_address("", &own), "no sender: never forwarded");
        assert!(!own_address("sam@example.com", &own));
    }

    #[test]
    fn a_filter_forward_is_marked() {
        let msg = db::messages::CachedMessage {
            uid: 1,
            folder: "INBOX".into(),
            message_id: None,
            in_reply_to: None,
            references_header: None,
            subject: "Hello".into(),
            from_address: "sam@example.com".into(),
            from_name: String::new(),
            to_addresses: String::new(),
            cc_addresses: String::new(),
            date: String::new(),
            flags: String::new(),
            size: 1,
            has_attachments: false,
            snippet: "Hi".into(),
            reaction: None,
            date_epoch: 0,
            fetched_from: None,
        };
        let fwd = forward_message("alex@example.com", "kim@example.net", &msg);
        assert!(fwd.filter_forward && fwd.subject == "Fwd: Hello");
        let bytes = crate::routes::send::build_rfc822_bytes(&fwd, "<a@example.com>").unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("X-Rave-Forwarded: yes\r\n"));
    }

    #[tokio::test]
    async fn the_forward_guard_stops_loops() {
        let data = tempfile::TempDir::new().unwrap();
        let pool = db::pool::DbPoolManager::new(data.path().to_str().unwrap().into(), 1, std::time::Duration::from_secs(60), 10);
        let imap = crate::imap::client::mock::MockImapClient::new();
        let creds = ImapCredentials { host: "imap.example.com".into(), port: 993, tls: true, email: "alex@example.com".into(), password: "x".into() };
        let mut config = crate::config::AppConfig::test_defaults();
        let mut guard = ForwardGuard::new(&config, "alex@example.com", "h");
        guard.own = Some(vec!["alex@example.com".into()]);
        guard.forwarded = Some([7].into_iter().collect());
        assert!(guard.allows(&pool, &imap, &creds, 8, "sam@example.com").await);
        assert!(!guard.allows(&pool, &imap, &creds, 7, "sam@example.com").await, "forwarded by a filter already");
        assert!(!guard.allows(&pool, &imap, &creds, 8, "Alex <alex@example.com>").await, "from the account itself");
        config.demo.mode = true;
        let mut demo = ForwardGuard::new(&config, "alex@example.com", "h");
        assert!(!demo.allows(&pool, &imap, &creds, 8, "sam@example.com").await, "never in the demo");
    }
}
