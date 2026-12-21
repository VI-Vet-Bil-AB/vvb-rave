//! Sharing across kinds (#194, `routes::sharing`) through the router with
//! three users: alice shares a calendar and a file with bob; carol is a user
//! of the server who shares nothing with either.
//!
//! The people suggestions list only who the user already shares with:
//! carol never appears for alice, whatever is typed, so the route is no way
//! to list the server's users.

use super::*;
use serde_json::{Value, json};

const ALICE: &str = "alice@example.com";
const BOB: &str = "bob@example.com";
const CAROL: &str = "carol@example.com";

type Auth = (String, String, String);

struct Env {
    _t: TestEnv,
    app: Router,
    services: AppServices,
    alice: (Auth, String),
    bob: (Auth, String),
    carol: (Auth, String),
}

async fn env() -> Env {
    let t = TestEnv::builder(ALICE).config(|c| c.files_enabled = true).build();
    let alice = (t.auth.clone(), t.hash.clone());
    let bob = t.add_user(BOB);
    let carol = t.add_user(CAROL);
    let services = t.services.clone();
    let logins = [(ALICE, alice.1.clone()), (BOB, bob.1.clone()), (CAROL, carol.1.clone())];
    crate::db::server::with_server_db(&services.server_db, move |c| {
        for (login, hash) in &logins {
            crate::db::server::record_login(c, login, hash, 1)?;
        }
        Ok(())
    })
    .await
    .unwrap();
    let app = create_router(services.clone());
    Env { _t: t, app, services, alice, bob, carol }
}

impl Env {
    async fn call(&self, who: &(Auth, String), method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method(method)
            .uri(uri)
            .header("x-requested-with", "XMLHttpRequest")
            .header("content-type", "application/json");
        for (name, value) in auth_headers(&who.0.0, &who.0.1, &who.0.2) {
            req = req.header(name, value);
        }
        let body = body.map_or_else(Body::empty, |b| Body::from(b.to_string()));
        let res = self.app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    /// Alice's calendar `name`; its id.
    async fn calendar(&self, name: &str) -> i64 {
        let (status, v) = self.call(&self.alice, "POST", "/api/calendar/calendars", Some(json!({ "name": name, "color": "green" }))).await;
        assert_eq!(status, StatusCode::CREATED, "{v}");
        v["id"].as_i64().unwrap()
    }

    /// Alice shares calendar `cal` with `login`; the share id.
    async fn share_calendar(&self, cal: i64, login: &str, role: &str) -> String {
        let (status, v) = self.call(&self.alice, "POST", &format!("/api/calendar/calendars/{cal}/members"), Some(json!({ "login": login, "role": role }))).await;
        assert_eq!(status, StatusCode::CREATED, "{v}");
        v["share"].as_str().unwrap().to_string()
    }

    /// Alice makes a folder in Files; its id.
    async fn folder(&self, name: &str) -> i64 {
        let (status, v) = self.call(&self.alice, "POST", "/api/files/folders", Some(json!({ "name": name }))).await;
        assert!(status.is_success(), "{status} {v}");
        v["id"].as_i64().or_else(|| v["folder"]["id"].as_i64()).unwrap()
    }

    async fn people(&self, who: &(Auth, String), q: &str) -> Vec<String> {
        let (status, v) = self.call(who, "GET", &format!("/api/sharing/people?q={q}"), None).await;
        assert_eq!(status, StatusCode::OK, "{v}");
        v["people"].as_array().unwrap().iter().map(|p| p["login"].as_str().unwrap().to_string()).collect()
    }
}

#[tokio::test]
async fn people_are_only_those_the_user_already_shares_with() {
    let e = env().await;
    // Nobody to suggest before anything is shared, even though bob and carol are users here.
    assert!(e.people(&e.alice, "").await.is_empty());
    assert!(e.people(&e.alice, "car").await.is_empty());

    let cal = e.calendar("Family").await;
    e.share_calendar(cal, BOB, "read").await;
    assert_eq!(e.people(&e.alice, "").await, [BOB]);
    // The member sees the owner; carol still sees nobody.
    assert_eq!(e.people(&e.bob, "").await, [ALICE]);
    assert!(e.people(&e.carol, "").await.is_empty());
    // Typing carol's login in full does not find her either.
    assert!(e.people(&e.alice, "carol%40example.com").await.is_empty());
    assert_eq!(e.people(&e.alice, "BO").await, [BOB]);

    // Where they share: the calendar, then a file too.
    let folder = e.folder("Plans").await;
    let (status, v) = e.call(&e.alice, "POST", &format!("/api/files/{folder}/shares"), Some(json!({ "login": BOB }))).await;
    assert_eq!(status, StatusCode::CREATED, "{v}");
    let (_, v) = e.call(&e.alice, "GET", "/api/sharing/people", None).await;
    assert_eq!(v["people"], json!([{ "login": BOB, "seen_in": ["calendar", "files"] }]));
}

#[tokio::test]
async fn people_with_a_shared_mailbox_are_its_other_members() {
    let e = env().await;
    crate::db::server::with_server_db(&e.services.server_db, |c| {
        c.execute_batch(
            "INSERT INTO shared_mailboxes (id, login, user_hash, name, password_enc, created_at, created_by)
                 VALUES (1, 'info@example.com', 'hinfo', 'Info', x'00', 1, 'admin@example.com');
             INSERT INTO shared_members (mailbox_id, login, role, state, added_at, added_by) VALUES
                 (1, 'alice@example.com', 'read', 'active', 1, 'admin@example.com'),
                 (1, 'carol@example.com', 'send', 'active', 1, 'admin@example.com');",
        )
        .map_err(|e| e.to_string())
    })
    .await
    .unwrap();
    assert_eq!(e.people(&e.alice, "").await, [CAROL]);
    assert_eq!(e.people(&e.carol, "").await, [ALICE]);
    assert!(e.people(&e.bob, "").await.is_empty());
}
