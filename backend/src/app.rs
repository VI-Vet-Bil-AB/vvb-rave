//! The application's shared services (`AppServices`): built once at start
//! (`main.rs`), layered onto the router, and taken by route handlers, the
//! feature modules they call, MCP, WebDAV, CalDAV and background work.

use std::sync::Arc;

use axum::Extension;

use crate::auth::session::SessionStore;
use crate::config::AppConfig;
use crate::imap::client::ImapClient;
use crate::link_proxy::LinkProxySecret;
use crate::mail_transport::MailTransport;
use crate::mfa::crypto::MfaCrypto;
use crate::mfa::passkey::PasskeyService;
use crate::realtime::events::EventBus;
use crate::realtime::idle::IdleManager;
use crate::smtp::client::SmtpClient;

/// All application-level services passed into the router at startup.
///
/// Add new services here rather than adding more parameters to `create_router`.
/// Tests build an `AppServices` with `test_services(...)` and override only
/// the fields they care about using struct update syntax.
#[derive(Clone)]
pub struct AppServices {
    pub config: Arc<AppConfig>,
    pub transport: Arc<MailTransport>,
    pub store: Arc<SessionStore>,
    pub imap_client: Arc<dyn ImapClient>,
    pub smtp_client: Arc<dyn SmtpClient>,
    pub http_client: Arc<reqwest::Client>,
    pub search_engine: Arc<crate::search::engine::SearchEngine>,
    pub event_bus: Arc<EventBus>,
    pub idle_manager: Arc<IdleManager>,
    pub sync_worker_manager: Arc<crate::realtime::worker::SyncWorkerManager>,
    pub outbox_worker_manager: Arc<crate::realtime::outbox_worker::OutboxWorkerManager>,
    pub mfa_crypto: Arc<MfaCrypto>,
    pub passkey_service: Arc<PasskeyService>,
    pub link_proxy_secret: Option<Arc<LinkProxySecret>>,
    pub draft_locks: Arc<crate::drafts::DraftLocks>,
    pub db_pool_manager: Arc<crate::db::pool::DbPoolManager>,
    /// DATA_DIR/server.sqlite: users and the administrators' log.
    pub server_db: Arc<crate::db::server::ServerDb>,
    /// Other accounts; `None` when FETCH_ACCOUNTS_ENABLED is off.
    pub fetch: Option<Arc<crate::fetch::FetchService>>,
    /// Administrators' re-authentications and rate limits.
    pub admin: Arc<crate::routes::admin::AdminState>,
    /// Office attachment previews; `None` without OFFICE_CONVERTER_URL.
    pub office_preview: Option<Arc<crate::office_preview::OfficePreview>>,
    /// AI agents (MCP): where the mail login comes from, per-token limits.
    pub mcp: Arc<crate::mcp::McpState>,
}

/// Lets handlers take a single `AppServices` param instead of one `Extension<Arc<X>>`
/// per service they need. All fields below are layered unconditionally on the
/// outer router in `create_router` except `link_proxy_secret`, which is optional.
impl<S> axum::extract::FromRequestParts<S> for AppServices
where
    S: Send + Sync,
{
    type Rejection = axum::response::Response;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        use axum::response::IntoResponse;

        macro_rules! ext {
            ($ty:ty) => {
                Extension::<$ty>::from_request_parts(parts, state)
                    .await
                    .map(|Extension(v)| v)
                    .map_err(IntoResponse::into_response)?
            };
        }

        Ok(AppServices {
            config: ext!(Arc<AppConfig>),
            transport: ext!(Arc<MailTransport>),
            store: ext!(Arc<SessionStore>),
            imap_client: ext!(Arc<dyn ImapClient>),
            smtp_client: ext!(Arc<dyn SmtpClient>),
            http_client: ext!(Arc<reqwest::Client>),
            search_engine: ext!(Arc<crate::search::engine::SearchEngine>),
            event_bus: ext!(Arc<EventBus>),
            idle_manager: ext!(Arc<IdleManager>),
            sync_worker_manager: ext!(Arc<crate::realtime::worker::SyncWorkerManager>),
            outbox_worker_manager: ext!(Arc<crate::realtime::outbox_worker::OutboxWorkerManager>),
            mfa_crypto: ext!(Arc<MfaCrypto>),
            passkey_service: ext!(Arc<PasskeyService>),
            link_proxy_secret: Extension::<Arc<LinkProxySecret>>::from_request_parts(parts, state)
                .await
                .ok()
                .map(|Extension(v)| v),
            draft_locks: ext!(Arc<crate::drafts::DraftLocks>),
            db_pool_manager: ext!(Arc<crate::db::pool::DbPoolManager>),
            server_db: ext!(Arc<crate::db::server::ServerDb>),
            fetch: ext!(Option<Arc<crate::fetch::FetchService>>),
            admin: ext!(Arc<crate::routes::admin::AdminState>),
            office_preview: ext!(Option<Arc<crate::office_preview::OfficePreview>>),
            mcp: ext!(Arc<crate::mcp::McpState>),
        })
    }
}
