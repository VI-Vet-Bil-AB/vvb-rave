//! Large files sent to a bridged chat without keeping a copy on this server.
//!
//! A file of at least [`super::upload::ASK_KEEP_BYTES`] sent to a bridged
//! room of the user's main account on this server's own homeserver may be
//! sent "not kept": its message carries [`NOT_KEPT_FIELD`], and once the
//! bridge reports it delivered to the network (`com.beeper.message_send_status`
//! with `SUCCESS`, a reference to the message) Rave deletes the file from
//! the homeserver's media store with Continuwuity's admin command
//! `media delete --mxc`, sent as the homeserver's admin account
//! (`_rave_admin`, its password from `CHAT_SECRETS_DIR/admin_password`).
//! The thumbnail stays. Native Matrix rooms always keep their files (other
//! members fetch them from the server), and so do external accounts.
//!
//! What is still to delete is kept per user in `DATA_DIR/<user>/matrix/unkept.json`
//! (room, event, file), so a restart in between loses nothing: each running
//! client checks its entries when a send status arrives, at start and every
//! [`RECHECK`]; an entry no delivery came for in [`GIVE_UP`] is dropped and
//! its file kept (the message failed or the bridge never said).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::Duration;

use matrix_sdk::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Notify;

/// The message content field that says the file is not kept here.
pub const NOT_KEPT_FIELD: &str = "se.sensnology.rave.not_kept";
/// The homeserver's admin account (deploy/stack/chat/init.sh).
const ADMIN_LOCALPART: &str = "_rave_admin";
/// The device the admin account signs in as (one, not one per login).
const ADMIN_DEVICE: &str = "RAVEMEDIA";
/// The per-user list of files still to delete.
pub const FILE: &str = "unkept.json";
/// How often the entries are checked besides when a send status arrives.
const RECHECK: Duration = Duration::from_secs(10 * 60);
/// An entry no delivery came for this long is dropped (the file is kept).
const GIVE_UP: i64 = 14 * 24 * 3600;

/// A file to delete once its message is delivered.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pending {
    pub room: String,
    pub event: String,
    pub mxc: String,
    /// When it was sent (seconds).
    pub at: i64,
}

/// Why a file could not be deleted.
#[derive(Debug)]
pub enum DeleteError {
    /// No admin account configured, or not this homeserver's file.
    NotPossible,
    Failed(String),
}

impl std::fmt::Display for DeleteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DeleteError::NotPossible => write!(f, "not possible here"),
            DeleteError::Failed(e) => write!(f, "{e}"),
        }
    }
}

struct Admin {
    http: reqwest::Client,
    homeserver: String,
    server_name: String,
    password: String,
    token: tokio::sync::Mutex<Option<String>>,
    room: tokio::sync::Mutex<Option<String>>,
}

static ADMIN: OnceLock<Admin> = OnceLock::new();

/// Set up deleting (internal mode with the admin password); without it no
/// file is sent "not kept".
pub fn configure(homeserver: &str, server_name: &str, password: Option<String>) {
    let Some(password) = password.filter(|p| !p.is_empty()) else { return };
    let Ok(http) = reqwest::Client::builder().timeout(Duration::from_secs(30)).build() else { return };
    let _ = ADMIN.set(Admin {
        http,
        homeserver: homeserver.trim_end_matches('/').to_string(),
        server_name: server_name.to_string(),
        password,
        token: Default::default(),
        room: Default::default(),
    });
}

/// Whether files can be sent "not kept" on this server.
pub fn available() -> bool {
    ADMIN.get().is_some()
}

/// The media ID of an `mxc://` URI on `server_name`, when it is a plain one
/// (it goes into an admin command).
fn own_media_id<'a>(mxc: &'a str, server_name: &str) -> Option<&'a str> {
    let (server, id) = mxc.strip_prefix("mxc://")?.split_once('/')?;
    (server == server_name && !id.is_empty() && id.len() <= 255 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).then_some(id)
}

impl Admin {
    /// A URL on the homeserver, each segment percent-encoded.
    fn endpoint(&self, segments: &[&str]) -> Result<url::Url, DeleteError> {
        let mut u = url::Url::parse(&self.homeserver).map_err(|e| DeleteError::Failed(e.to_string()))?;
        u.path_segments_mut().map_err(|_| DeleteError::Failed("bad homeserver URL".into()))?.pop_if_empty().extend(segments);
        Ok(u)
    }

    async fn login(&self) -> Result<String, DeleteError> {
        let body = serde_json::json!({
            "type": "m.login.password",
            "identifier": {"type": "m.id.user", "user": ADMIN_LOCALPART},
            "password": self.password,
            "device_id": ADMIN_DEVICE,
            "initial_device_display_name": "Rave media cleanup",
        });
        let r = self.http.post(self.endpoint(&["_matrix", "client", "v3", "login"])?).json(&body).send().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        if !r.status().is_success() {
            return Err(DeleteError::Failed(format!("admin login: status {}", r.status())));
        }
        let v: Value = r.json().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        v["access_token"].as_str().map(str::to_string).ok_or_else(|| DeleteError::Failed("admin login: no token".into()))
    }

    async fn token(&self, fresh: bool) -> Result<String, DeleteError> {
        let mut t = self.token.lock().await;
        if fresh || t.is_none() {
            *t = Some(self.login().await?);
        }
        Ok(t.clone().unwrap_or_default())
    }

    async fn admin_room(&self, token: &str) -> Result<String, DeleteError> {
        let mut room = self.room.lock().await;
        if let Some(r) = room.as_ref() {
            return Ok(r.clone());
        }
        let alias = format!("#admins:{}", self.server_name);
        let url = self.endpoint(&["_matrix", "client", "v3", "directory", "room", &alias])?;
        let r = self.http.get(url).bearer_auth(token).send().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        let v: Value = r.json().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        let id = v["room_id"].as_str().ok_or_else(|| DeleteError::Failed("no admin room".into()))?.to_string();
        *room = Some(id.clone());
        Ok(id)
    }

    /// Whether the homeserver still serves the file (as the admin).
    async fn still_there(&self, token: &str, media_id: &str) -> Result<bool, DeleteError> {
        let url = self.endpoint(&["_matrix", "client", "v1", "media", "download", &self.server_name, media_id])?;
        // Only the status: the body is dropped unread.
        let r = self.http.get(url).bearer_auth(token).send().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        Ok(r.status().is_success())
    }

    async fn delete(&self, mxc: &str) -> Result<(), DeleteError> {
        let id = own_media_id(mxc, &self.server_name).ok_or(DeleteError::NotPossible)?;
        let mut token = self.token(false).await?;
        let room = match self.admin_room(&token).await {
            Ok(r) => r,
            Err(_) => {
                token = self.token(true).await?;
                self.admin_room(&token).await?
            }
        };
        let body = serde_json::json!({"msgtype": "m.text", "body": format!("!admin media delete --mxc mxc://{}/{id}", self.server_name)});
        let txn = uuid::Uuid::new_v4().simple().to_string();
        let url = self.endpoint(&["_matrix", "client", "v3", "rooms", &room, "send", "m.room.message", &txn])?;
        let r = self.http.put(url).bearer_auth(&token).json(&body).send().await.map_err(|e| DeleteError::Failed(e.without_url().to_string()))?;
        if !r.status().is_success() {
            *self.token.lock().await = None;
            return Err(DeleteError::Failed(format!("admin command: status {}", r.status())));
        }
        // The server runs the command after it answers: wait until the file
        // is gone.
        for _ in 0..15 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if !self.still_there(&token, id).await? {
                return Ok(());
            }
        }
        Err(DeleteError::Failed("the file is still there".into()))
    }
}

/// Delete a file of this server's homeserver from its media store.
pub async fn delete(mxc: &str) -> Result<(), DeleteError> {
    ADMIN.get().ok_or(DeleteError::NotPossible)?.delete(mxc).await
}

/// One write at a time to the users' lists.
static LIST_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn read(path: &Path) -> Vec<Pending> {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write(path: &Path, list: &[Pending]) -> std::io::Result<()> {
    if list.is_empty() {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(list).unwrap_or_default())?;
    std::fs::rename(tmp, path)
}

/// Remember a file to delete once its message is delivered, and look now.
pub async fn add(path: &Path, user: &str, p: Pending) {
    {
        let _g = LIST_LOCK.lock().await;
        let mut list = read(path);
        list.push(p);
        if let Err(e) = write(path, &list) {
            tracing::warn!(error = %e, "Chat: could not note a file to delete after delivery");
        }
    }
    nudge(user);
}

static NUDGES: LazyLock<Mutex<HashMap<String, Arc<Notify>>>> = LazyLock::new(Default::default);

fn notify_of(user: &str) -> Arc<Notify> {
    NUDGES.lock().unwrap().entry(user.to_string()).or_default().clone()
}

/// A send status arrived for one of the user's messages: check the list.
pub fn nudge(user: &str) {
    if available() {
        notify_of(user).notify_one();
    }
}

/// Whether a send status content says the message reached the network.
fn delivered(content: &Value) -> bool {
    content["status"].as_str() == Some("SUCCESS")
}

/// What the bridge said about a message: delivered or not (yet).
async fn was_delivered(client: &Client, p: &Pending) -> Result<bool, String> {
    use matrix_sdk::ruma::api::client::relations::get_relating_events_with_rel_type_and_event_type::v1::Request;
    use matrix_sdk::ruma::events::relation::RelationType;
    use matrix_sdk::ruma::{OwnedEventId, OwnedRoomId};
    let room = OwnedRoomId::try_from(p.room.as_str()).map_err(|e| e.to_string())?;
    let event = OwnedEventId::try_from(p.event.as_str()).map_err(|e| e.to_string())?;
    let req = Request::new(room, event, RelationType::Reference, "com.beeper.message_send_status".into());
    let res = client.send(req).await.map_err(|e| e.to_string())?;
    Ok(res.chunk.iter().filter_map(|raw| raw.deserialize_as::<Value>().ok()).any(|ev| delivered(&ev["content"])))
}

/// Go through the user's list once: delete what was delivered, drop what
/// waited too long.
async fn check(client: &Client, path: &Path) {
    let list = { let _g = LIST_LOCK.lock().await; read(path) };
    if list.is_empty() {
        return;
    }
    let mut done = Vec::new();
    for p in &list {
        match was_delivered(client, p).await {
            Ok(true) => match delete(&p.mxc).await {
                Ok(()) => {
                    tracing::info!("Chat: a large file was deleted from the homeserver after delivery");
                    done.push(p.clone());
                }
                Err(DeleteError::NotPossible) => done.push(p.clone()),
                Err(e) => tracing::warn!(error = %e, "Chat: could not delete a delivered file from the homeserver"),
            },
            Ok(false) if now() - p.at > GIVE_UP => {
                tracing::info!("Chat: no delivery for a file sent not to keep; it stays on the homeserver");
                done.push(p.clone());
            }
            Ok(false) => {}
            Err(e) => tracing::debug!(error = %e, "Chat: send status of a file not to keep"),
        }
    }
    if done.is_empty() {
        return;
    }
    let _g = LIST_LOCK.lock().await;
    let rest: Vec<Pending> = read(path).into_iter().filter(|p| !done.contains(p)).collect();
    if let Err(e) = write(path, &rest) {
        tracing::warn!(error = %e, "Chat: could not update the files to delete");
    }
}

/// The worker of one running main client: checks the list at start, when
/// a send status arrives and every [`RECHECK`].
pub fn spawn(client: Client, user: String, path: PathBuf) -> Option<tokio::task::JoinHandle<()>> {
    if !available() {
        return None;
    }
    let notify = notify_of(&user);
    Some(tokio::spawn(async move {
        loop {
            check(&client, &path).await;
            let _ = tokio::time::timeout(RECHECK, notify.notified()).await;
            // Let the bridge's status event reach the homeserver's relations.
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_servers_plain_media_ids() {
        assert_eq!(own_media_id("mxc://chat.internal/AbC_9-x", "chat.internal"), Some("AbC_9-x"));
        assert_eq!(own_media_id("mxc://example.com/AbC", "chat.internal"), None);
        assert_eq!(own_media_id("mxc://chat.internal/a b", "chat.internal"), None);
        assert_eq!(own_media_id("mxc://chat.internal/a\n!admin users deactivate", "chat.internal"), None);
        assert_eq!(own_media_id("mxc://chat.internal/", "chat.internal"), None);
        assert_eq!(own_media_id("https://chat.internal/a", "chat.internal"), None);
    }

    #[test]
    fn delivery_by_status() {
        assert!(delivered(&serde_json::json!({"status": "SUCCESS"})));
        assert!(!delivered(&serde_json::json!({"status": "PENDING"})));
        assert!(!delivered(&serde_json::json!({"status": "FAIL_RETRIABLE"})));
        assert!(!delivered(&serde_json::json!({})));
    }

    /// The admin command against a real Continuwuity: `RAVE_TEST_HS`,
    /// `RAVE_TEST_HS_SERVER_NAME`, `RAVE_TEST_HS_ADMIN_PASSWORD`.
    #[tokio::test]
    #[ignore = "needs a homeserver (RAVE_TEST_HS)"]
    async fn deletes_a_file_on_continuwuity() {
        let env = |k: &str| std::env::var(k).unwrap();
        configure(&env("RAVE_TEST_HS"), &env("RAVE_TEST_HS_SERVER_NAME"), Some(env("RAVE_TEST_HS_ADMIN_PASSWORD")));
        let admin = ADMIN.get().unwrap();
        let token = admin.token(false).await.unwrap();
        let url = admin.endpoint(&["_matrix", "media", "v3", "upload"]).unwrap();
        let r: Value = admin.http.post(url).bearer_auth(&token).header("Content-Type", "application/octet-stream").body(vec![7u8; 4096]).send().await.unwrap().json().await.unwrap();
        let mxc = r["content_uri"].as_str().unwrap().to_string();
        let id = own_media_id(&mxc, &admin.server_name).unwrap().to_string();
        assert!(admin.still_there(&token, &id).await.unwrap());
        delete(&mxc).await.unwrap();
        assert!(!admin.still_there(&token, &id).await.unwrap());
        assert!(matches!(delete("mxc://example.com/abc").await, Err(DeleteError::NotPossible)));
    }

    #[tokio::test]
    async fn the_list_survives_and_empties() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE);
        let p = Pending { room: "!r:example.com".into(), event: "$e".into(), mxc: "mxc://example.com/a".into(), at: 1 };
        add(&path, "u", p.clone()).await;
        add(&path, "u", Pending { event: "$f".into(), ..p.clone() }).await;
        assert_eq!(read(&path).len(), 2);
        write(&path, &[]).unwrap();
        assert!(!path.exists(), "an empty list leaves no file");
        write(&path, &[]).unwrap();
    }
}
