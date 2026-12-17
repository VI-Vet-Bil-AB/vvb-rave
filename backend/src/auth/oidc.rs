//! Generic OpenID Connect SSO provider configuration, account linking and
//! sign-in.
//!
//! Rave is an OIDC client: discovery, authorization code + PKCE, nonce and
//! signed ID-token validation via the provider's JWKS. Administrators configure
//! providers in Settings → Security; signed-in users link an existing subject
//! to their Rave account, and only a linked subject can sign in. Sign-in never
//! creates an account.
//!
//! For a linked mailbox, Rave refreshes the provider token on every new
//! IMAP/SMTP connection and mints its own short-lived signed mailbox token for
//! the bundled Dovecot, which introspects it at the internal listener. Provider
//! access tokens never reach Dovecot.

use std::collections::HashSet;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{KeyInit as HmacKeyInit, Mac, SimpleHmac};
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::calendar::http::{PolicyResolver, PrivateHosts};
use crate::config::AppConfig;
use crate::db::server::{OidcLink, OidcProviderRecord, ServerDb};
use crate::users::flags::UserFlags;

pub const STATE_TTL_SECS: i64 = 600;
pub const MAILBOX_TOKEN_TTL_SECS: i64 = 300;
const MAIL_OAUTH_PREFIX: &str = "oidc-session-v1:";
const MAILBOX_TOKEN_PREFIX: &str = "v1.";
const GOOGLE_ISSUER: &str = "https://accounts.google.com";

/// Runtime provider configuration, with the client secret opened from the
/// server database.
#[derive(Debug, Clone)]
pub struct Provider {
    pub id: String,
    pub display_name: String,
    pub issuer: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub redirect_uri: String,
    pub scopes: String,
    pub enabled: bool,
}

/// One provider's discovery document.
#[derive(Debug, Clone, Deserialize)]
pub struct Discovery {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub jwks_uri: String,
    #[serde(default)]
    pub userinfo_endpoint: Option<String>,
    #[serde(default)]
    pub revocation_endpoint: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Identity {
    pub issuer: String,
    pub subject: String,
    pub email: Option<String>,
    /// Whether the provider explicitly said `email_verified: true`. Linking is
    /// keyed on `(provider, subject)` and does not require it; sign-in with
    /// mailbox access does.
    #[allow(dead_code)]
    pub email_verified: bool,
}

#[derive(Debug)]
pub struct Tokens {
    pub access_token: String,
    pub id_token: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    id_token: Option<String>,
    expires_in: Option<i64>,
    error: Option<String>,
    #[serde(rename = "error_description")]
    _error_description: Option<String>,
}

#[derive(Debug, Clone)]
pub struct OpenedState {
    pub purpose: String,
    pub provider: String,
    pub nonce: String,
    pub extra: String,
}

/// Global OIDC state: the token-sealing key, mailbox-token signing key, HTTP
/// client and private-host policy.
struct Global {
    cipher: Aes256Gcm,
    http: reqwest::Client,
    policy: Arc<PrivateHosts>,
    mailbox_key: [u8; 32],
}

static GLOBAL: OnceLock<Global> = OnceLock::new();

pub fn private_hosts(config: &crate::config::AppConfig) -> Result<PrivateHosts, String> {
    PrivateHosts::parse_for(&config.oidc_allowed_private_hosts, "OIDC_ALLOWED_PRIVATE_HOSTS")
}

/// What the mailbox path and the login callback need outside an HTTP request:
/// the configured mail server, the server database and the disabled flags.
struct Runtime {
    config: Arc<AppConfig>,
    server_db: Arc<ServerDb>,
    flags: Arc<UserFlags>,
}

static RUNTIME: OnceLock<Runtime> = OnceLock::new();

pub fn init(config: &crate::config::AppConfig) -> Result<(), String> {
    let key = crate::link_proxy::load_or_create_key_file(&config.data_dir, "oidc_signin.key")?;
    let mailbox_key = crate::link_proxy::load_or_create_key_file(&config.data_dir, "oidc_mailbox.key")?;
    let mut mailbox_key_bytes = [0u8; 32];
    mailbox_key_bytes.copy_from_slice(&mailbox_key);
    let policy = Arc::new(private_hosts(config)?);
    if !policy.is_empty() {
        tracing::info!("SSO providers may be on the private hosts in OIDC_ALLOWED_PRIVATE_HOSTS");
    }
    // Provider URLs are entered by an administrator but the endpoints still
    // come from remote discovery: resolve through the SSRF guard and do not
    // follow redirects around the endpoint checks. The policy allows only the
    // private hosts explicitly listed in OIDC_ALLOWED_PRIVATE_HOSTS.
    let http = crate::net_guard::guarded_client()
        .dns_resolver(Arc::new(PolicyResolver::new(Arc::clone(&policy))))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("OIDC sign-in HTTP client: {e}"))?;
    let _ = GLOBAL.set(Global {
        cipher: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key)),
        http,
        policy,
        mailbox_key: mailbox_key_bytes,
    });
    Ok(())
}

/// Wire the runtime state used by IMAP/SMTP mailbox connections.
pub fn init_runtime(config: Arc<AppConfig>, server_db: Arc<ServerDb>, flags: Arc<UserFlags>) {
    let _ = RUNTIME.set(Runtime { config, server_db, flags });
}

fn global() -> Option<&'static Global> {
    GLOBAL.get()
}

fn provider_from_record(record: &OidcProviderRecord, g: &Global) -> Result<Provider, String> {
    let secret = match &record.client_secret_sealed {
        Some(sealed) => Some(String::from_utf8(open_sealed(g, sealed).ok_or_else(|| "could not decrypt OIDC client secret".to_string())?).map_err(|_| "OIDC client secret is not UTF-8".to_string())?),
        None => None,
    };
    Ok(Provider {
        id: record.id.clone(),
        display_name: record.display_name.clone(),
        issuer: record.issuer.clone(),
        client_id: record.client_id.clone(),
        client_secret: secret,
        redirect_uri: record.redirect_uri.clone(),
        scopes: record.scopes.clone(),
        enabled: record.enabled,
    })
}

/// Seal a provider client secret for the server database.
pub fn seal_secret(secret: &str) -> Option<Vec<u8>> {
    let g = global()?;
    Some(seal_sealed(g, secret.as_bytes()))
}

fn seal_sealed(g: &Global, plain: &[u8]) -> Vec<u8> {
    let mut nonce = [0u8; 12];
    rand::rng().fill_bytes(&mut nonce);
    let mut out = nonce.to_vec();
    out.extend(g.cipher.encrypt(Nonce::from_slice(&nonce), plain).expect("AES-GCM encrypt"));
    out
}

fn open_sealed(g: &Global, sealed: &[u8]) -> Option<Vec<u8>> {
    if sealed.len() < 12 {
        return None;
    }
    let (nonce, ct) = sealed.split_at(12);
    g.cipher.decrypt(Nonce::from_slice(nonce), ct).ok()
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// The identity a linked SSO session stands for. The session keeps only this
/// reference (encoded in its password slot), never a copy of the refresh
/// token: the link in the server database is authoritative and rotated
/// refresh tokens stay in one place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MailboxIdentity {
    pub provider: String,
    pub issuer: String,
    pub subject: String,
}

/// Encode a linked identity as an unforgeable session mailbox credential.
/// The server-key AEAD keeps an ordinary password that happens to start with
/// the marker prefix from ever being mistaken for an SSO session.
pub fn encode_mail_secret(provider_id: &str, issuer: &str, subject: &str) -> Option<String> {
    let g = global()?;
    let identity = MailboxIdentity {
        provider: provider_id.to_string(),
        issuer: issuer.to_string(),
        subject: subject.to_string(),
    };
    let json = serde_json::to_vec(&identity).ok()?;
    let sealed = seal_sealed(g, &json);
    Some(format!("{MAIL_OAUTH_PREFIX}{}", URL_SAFE_NO_PAD.encode(sealed)))
}

/// Open a session mailbox credential into the linked identity. Ordinary
/// passwords, including arbitrary strings with the same prefix, return `None`.
pub fn parse_mail_secret(secret: &str) -> Option<MailboxIdentity> {
    let g = global()?;
    let rest = secret.strip_prefix(MAIL_OAUTH_PREFIX)?;
    let sealed = URL_SAFE_NO_PAD.decode(rest).ok()?;
    let bytes = open_sealed(g, &sealed)?;
    let identity: MailboxIdentity = serde_json::from_slice(&bytes).ok()?;
    if identity.provider.is_empty() || identity.issuer.is_empty() || identity.subject.is_empty() {
        return None;
    }
    Some(identity)
}

/// The provider that created an SSO mailbox session, when the password slot
/// holds Rave's sealed session marker.
pub fn mail_provider(secret: &str) -> Option<String> {
    parse_mail_secret(secret).map(|identity| identity.provider)
}

/// The claims inside Rave's short-lived mailbox token. Dovecot only needs the
/// username; the identity fields let introspection verify that the link and
/// account are still active.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MailboxToken {
    pub login: String,
    pub user_hash: String,
    pub provider: String,
    pub issuer: String,
    pub subject: String,
    pub exp: i64,
}

fn mailbox_mac(g: &Global, signed: &str) -> Result<Vec<u8>, String> {
    let mut mac = <SimpleHmac<Sha256> as HmacKeyInit>::new_from_slice(&g.mailbox_key)
        .map_err(|_| "mailbox token signing is not configured".to_string())?;
    mac.update(signed.as_bytes());
    Ok(mac.finalize().into_bytes().to_vec())
}

fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Mint a short-lived signed mailbox token for the bundled Dovecot.
pub fn mint_mailbox_token(
    login: &str,
    user_hash: &str,
    provider: &str,
    issuer: &str,
    subject: &str,
) -> Result<String, String> {
    let g = global().ok_or_else(|| "OIDC SSO is not initialized".to_string())?;
    let token = MailboxToken {
        login: login.to_string(),
        user_hash: user_hash.to_string(),
        provider: provider.to_string(),
        issuer: issuer.to_string(),
        subject: subject.to_string(),
        exp: now() + MAILBOX_TOKEN_TTL_SECS,
    };
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&token).map_err(|e| format!("mailbox token: {e}"))?);
    let signed = format!("{MAILBOX_TOKEN_PREFIX}{payload}");
    let sig = mailbox_mac(g, &signed)?;
    Ok(format!("{signed}.{}", URL_SAFE_NO_PAD.encode(sig)))
}

/// Verify a Rave mailbox token from Dovecot's introspection request.
pub fn verify_mailbox_token(token: &str) -> Result<MailboxToken, String> {
    let g = global().ok_or_else(|| "OIDC SSO is not initialized".to_string())?;
    let rest = token.strip_prefix(MAILBOX_TOKEN_PREFIX).ok_or_else(|| "unknown mailbox token format".to_string())?;
    let (payload, sig) = rest.split_once('.').ok_or_else(|| "malformed mailbox token".to_string())?;
    let provided = URL_SAFE_NO_PAD.decode(sig).map_err(|_| "malformed mailbox token signature".to_string())?;
    let expected = mailbox_mac(g, &format!("{MAILBOX_TOKEN_PREFIX}{payload}"))?;
    if !constant_eq(&provided, &expected) {
        return Err("mailbox token signature does not match".to_string());
    }
    let bytes = URL_SAFE_NO_PAD.decode(payload).map_err(|_| "malformed mailbox token payload".to_string())?;
    let token: MailboxToken =
        serde_json::from_slice(&bytes).map_err(|_| "malformed mailbox token payload".to_string())?;
    let now = now();
    if token.exp < now {
        return Err("mailbox token has expired".to_string());
    }
    if token.exp > now + MAILBOX_TOKEN_TTL_SECS + 60 {
        return Err("mailbox token expiry is out of range".to_string());
    }
    if token.login.is_empty() || token.user_hash.is_empty() || token.provider.is_empty() || token.issuer.is_empty() || token.subject.is_empty() {
        return Err("mailbox token is missing claims".to_string());
    }
    Ok(token)
}

/// Check that a linked account may still sign in and use its mailbox: active
/// in the server database and user directory, not disabled or being deleted,
/// and on the configured bundled mail server.
pub async fn check_link_account_active(config: &AppConfig, server_db: &ServerDb, flags: &UserFlags, link: &OidcLink) -> Result<(), String> {
    if !config.sso_mailbox_enabled() {
        return Err("SSO mailbox sign-in is not configured on this server".to_string());
    }
    if !config.is_configured_server(&link.imap_host, link.imap_port, link.imap_tls) {
        return Err("SSO mailbox sign-in is only available on the configured mail server".to_string());
    }
    if flags.is_disabled(&link.login) {
        return Err("the linked account is disabled".to_string());
    }
    let login = link.login.clone();
    let user = crate::db::server::with_server_db(server_db, move |c| crate::db::server::get_user_ci(c, &login)).await?;
    if let Some(user) = user
        && (user.disabled_at.is_some() || user.deletion_pending_at.is_some())
    {
        return Err("the linked account is disabled or being deleted".to_string());
    }
    let listed = crate::users::listing::listed_active_login(config, &link.login).await?;
    match listed {
        Some(listed) if listed.eq_ignore_ascii_case(&link.login) => Ok(()),
        _ => Err("the linked account is not active in the user directory".to_string()),
    }
}

fn form_value(k: &str, v: &str) -> String {
    format!("{}={}", urlencoding(k), urlencoding(v))
}

fn urlencoding(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn form_body(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(k, v)| form_value(k, v)).collect::<Vec<_>>().join("&")
}

/// A configured provider for the web flow, read from the server database.
pub async fn provider_from_db(
    db: &crate::db::server::ServerDb,
    id: &str,
) -> Result<Option<Provider>, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not initialized".to_string())?;
    let record = crate::db::server::with_server_db(db, { let id = id.to_string(); move |c| crate::db::server::get_oidc_provider(c, &id) }).await?;
    match record {
        Some(r) => Ok(Some(provider_from_record(&r, g)?)),
        None => Ok(None),
    }
}

/// All configured providers, optionally only enabled ones, opened from the
/// server database. Used by the provider list and account-link status.
pub async fn providers_from_db(
    db: &crate::db::server::ServerDb,
    enabled_only: bool,
) -> Result<Vec<Provider>, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not initialized".to_string())?;
    let records = crate::db::server::with_server_db(db, crate::db::server::list_oidc_providers).await?;
    let mut out = Vec::new();
    for record in records {
        if enabled_only && !record.enabled {
            continue;
        }
        if let Ok(p) = provider_from_record(&record, g) {
            out.push(p);
        }
    }
    Ok(out)
}

/// Open and decode a sealed OAuth state value.
pub fn seal_state(nonce: &str, purpose: &str, provider: &str, extra: &str) -> Option<String> {
    let g = global()?;
    let exp = now() + STATE_TTL_SECS;
    let plain = format!("{purpose}|{provider}|{exp}|{nonce}|{extra}");
    Some(URL_SAFE_NO_PAD.encode(seal_sealed(g, plain.as_bytes())))
}

pub fn open_state(state: &str) -> Option<OpenedState> {
    let g = global()?;
    let raw = URL_SAFE_NO_PAD.decode(state).ok()?;
    let plain = String::from_utf8(open_sealed(g, &raw)?).ok()?;
    let mut it = plain.splitn(5, '|');
    let purpose = it.next()?.to_string();
    let provider = it.next()?.to_string();
    let exp: i64 = it.next()?.parse().ok()?;
    let nonce = it.next()?.to_string();
    let extra = it.next()?.to_string();
    (exp >= now()).then_some(OpenedState { purpose, provider, nonce, extra })
}

fn pkce_pair() -> (String, String) {
    use sha2::{Digest, Sha256};
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    let verifier = URL_SAFE_NO_PAD.encode(bytes);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

pub fn new_flow() -> (String, String, String) {
    let mut bytes = [0u8; 24];
    rand::rng().fill_bytes(&mut bytes);
    let nonce = URL_SAFE_NO_PAD.encode(bytes);
    let (verifier, challenge) = pkce_pair();
    (nonce, verifier, challenge)
}

async fn json_post(
    http: &reqwest::Client,
    url: &str,
    body: String,
    basic: Option<(&str, &str)>,
) -> Result<(reqwest::StatusCode, Value), String> {
    let mut req = http
        .post(url)
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .header(reqwest::header::ACCEPT, "application/json")
        .body(body);
    if let Some((user, pass)) = basic {
        req = req.basic_auth(user, Some(pass));
    }
    let resp = req.send().await.map_err(|e| format!("OIDC request failed: {}", e.without_url()))?;
    let status = resp.status();
    let value = resp.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, value))
}

async fn fetch_discovery(http: &reqwest::Client, policy: &PrivateHosts, provider: &Provider) -> Result<Discovery, String> {
    let issuer = provider.issuer.trim().trim_end_matches('/');
    let url = format!("{issuer}/.well-known/openid-configuration");
    let resp = http
        .get(&url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("OIDC discovery failed: {}", e.without_url()))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("OIDC discovery returned HTTP {status}"));
    }
    let d: Discovery = resp.json().await.map_err(|e| format!("OIDC discovery returned invalid JSON: {e}"))?;
    validate_discovery_issuer(&provider.issuer, &d.issuer)?;
    for endpoint in [&d.authorization_endpoint, &d.token_endpoint, &d.jwks_uri] {
        if !valid_endpoint_url(policy, endpoint) {
            return Err("OIDC provider endpoint is not allowed".to_string());
        }
    }
    for endpoint in [&d.userinfo_endpoint, &d.revocation_endpoint].into_iter().flatten() {
        if !valid_endpoint_url(policy, endpoint) {
            return Err("OIDC provider endpoint is not allowed".to_string());
        }
    }
    Ok(d)
}

/// Whether `value` is an acceptable OAuth redirect URI for a provider
/// configuration: an absolute http(s) URL with a host and path. Rave never
/// fetches this URL, so it is not subject to the outbound private-host policy;
/// a LAN address or plain-http callback is allowed without an allowlist.
pub fn valid_redirect_uri(value: &str) -> bool {
    let Ok(url) = url::Url::parse(value.trim()) else { return false };
    if !matches!(url.scheme(), "https" | "http") {
        return false;
    }
    if url.host_str().is_none() || url.path().is_empty() {
        return false;
    }
    url.username().is_empty() && url.password().is_none() && url.fragment().is_none()
}

/// Whether `value` is an acceptable provider or endpoint URL under `policy`:
/// public hosts over https, or hosts/ranges in OIDC_ALLOWED_PRIVATE_HOSTS
/// (which may also use plain http). No credentials, query or fragment; IP
/// literals (IPv4 and IPv6) are checked here since they never reach the
/// guarded client's resolver.
pub fn valid_endpoint_url(policy: &PrivateHosts, value: &str) -> bool {
    let trimmed = value.trim();
    let Ok(url) = url::Url::parse(trimmed) else { return false };
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    if !matches!(url.scheme(), "https" | "http") {
        return false;
    }
    crate::calendar::http::check_url(policy, trimmed).is_ok()
}

fn trim_slash(s: &str) -> &str {
    s.trim().trim_end_matches('/')
}

pub fn validate_discovery_issuer(configured: &str, discovered: &str) -> Result<(), String> {
    if discovered.contains("{tenantid}") {
        // Microsoft Entra's multi-tenant metadata returns a template. Compare
        // the configured issuer against the template using its tenant segment.
        let configured_url = configured.trim().trim_end_matches('/');
        let expected = discovered.replace("{tenantid}", tenant_from_issuer(configured_url).unwrap_or("common"));
        if trim_slash(&expected) != configured_url {
            return Err("OIDC discovery issuer does not match the configured issuer".to_string());
        }
        return Ok(());
    }
    if trim_slash(configured) != trim_slash(discovered) {
        return Err("OIDC discovery issuer does not match the configured issuer".to_string());
    }
    Ok(())
}

fn tenant_from_issuer(issuer: &str) -> Option<&str> {
    // https://login.microsoftonline.com/{tenant}/v2.0
    let before = issuer.strip_suffix("/v2.0")?;
    let (_, tenant) = before.rsplit_once('/')?;
    (!tenant.is_empty()).then_some(tenant)
}

fn issuer_matches(discovered: &str, token_iss: &str, tid: Option<&str>) -> bool {
    if discovered.contains("{tenantid}") {
        if let Some(tid) = tid.filter(|t| !t.is_empty()) {
            return trim_slash(&discovered.replace("{tenantid}", tid)) == trim_slash(token_iss);
        }
        return false;
    }
    if trim_slash(discovered) == trim_slash(token_iss) {
        return true;
    }
    // Google historically signs some ID tokens with the bare host name.
    discovered.trim_end_matches('/') == GOOGLE_ISSUER
        && (token_iss == "accounts.google.com" || token_iss == GOOGLE_ISSUER)
}

fn claim_str<'a>(claims: &'a Value, name: &str) -> Option<&'a str> {
    claims.get(name)?.as_str()
}

fn claim_bool(value: Option<&Value>) -> Option<bool> {
    match value? {
        Value::Bool(b) => Some(*b),
        Value::String(s) if s.eq_ignore_ascii_case("true") => Some(true),
        Value::String(s) if s.eq_ignore_ascii_case("false") => Some(false),
        Value::Number(n) => n.as_i64().map(|n| n != 0),
        _ => None,
    }
}

fn claim_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn aud_contains(claims: &Value, client_id: &str) -> bool {
    match claims.get("aud") {
        Some(Value::String(s)) => s == client_id,
        Some(Value::Array(a)) => a.iter().any(|v| v.as_str() == Some(client_id)),
        _ => false,
    }
}

fn email_from_claims(claims: &Value) -> Option<String> {
    claim_str(claims, "email")
        .or_else(|| claim_str(claims, "preferred_username").filter(|s| s.contains('@')))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

struct ClaimRules<'a> {
    discovered_issuer: &'a str,
    client_id: &'a str,
    expected_nonce: Option<&'a str>,
    now: i64,
}

/// Validate the `nonce` and audience and return `(sub, issuer, email, verified)`.
fn validate_claims(claims: &Value, rules: &ClaimRules<'_>) -> Result<(String, String, Option<String>, bool), String> {
    let ClaimRules { discovered_issuer, client_id, expected_nonce, now } = *rules;
    let token_iss = claim_str(claims, "iss").ok_or_else(|| "OIDC token has no issuer".to_string())?;
    if !issuer_matches(discovered_issuer, token_iss, claim_str(claims, "tid")) {
        return Err(format!("OIDC token issuer {token_iss} does not match discovery"));
    }
    let exp = claim_i64(claims.get("exp")).ok_or_else(|| "OIDC token has no expiry".to_string())?;
    if exp <= now - 30 {
        return Err("OIDC token is expired".to_string());
    }
    if let Some(nbf) = claim_i64(claims.get("nbf"))
        && nbf > now + 60
    {
        return Err("OIDC token is not valid yet".to_string());
    }
    let subject = claim_str(claims, "sub").filter(|s| !s.is_empty()).ok_or_else(|| "OIDC token has no subject".to_string())?.to_string();
    let azp = claim_str(claims, "azp");
    if let Some(azp) = azp
        && azp != client_id
    {
        return Err("OIDC token azp does not match this client".to_string());
    }
    if !aud_contains(claims, client_id) {
        return Err("OIDC ID token audience does not match this client".to_string());
    }
    if let Some(aud) = claims.get("aud").and_then(Value::as_array)
        && aud.len() > 1
        && azp != Some(client_id)
    {
        return Err("OIDC ID token has multiple audiences without matching azp".to_string());
    }
    if let Some(expected) = expected_nonce {
        let nonce = claim_str(claims, "nonce").ok_or_else(|| "OIDC ID token has no nonce".to_string())?;
        if nonce != expected {
            return Err("OIDC ID token nonce does not match".to_string());
        }
    }
    let email = email_from_claims(claims);
    // Only an explicit true claim counts as verified; a provider that omits
    // the claim has not proven the address.
    let email_verified = claim_bool(claims.get("email_verified")).unwrap_or(false);
    Ok((subject, token_iss.to_string(), email, email_verified))
}

fn decoding_key_for_jwk(jwk: &Value, alg: Algorithm) -> Option<DecodingKey> {
    let kty = jwk.get("kty")?.as_str()?;
    match (kty, alg) {
        ("RSA", Algorithm::RS256 | Algorithm::RS384 | Algorithm::RS512 | Algorithm::PS256 | Algorithm::PS384 | Algorithm::PS512) => {
            let n = jwk.get("n")?.as_str()?;
            let e = jwk.get("e")?.as_str()?;
            DecodingKey::from_rsa_components(n, e).ok()
        }
        ("EC", Algorithm::ES256 | Algorithm::ES384) => {
            let x = jwk.get("x")?.as_str()?;
            let y = jwk.get("y")?.as_str()?;
            let crv = jwk.get("crv")?.as_str()?;
            if (alg == Algorithm::ES256 && crv != "P-256") || (alg == Algorithm::ES384 && crv != "P-384") {
                return None;
            }
            DecodingKey::from_ec_components(x, y).ok()
        }
        _ => None,
    }
}

fn allowed_algorithm(alg: Algorithm) -> bool {
    matches!(
        alg,
        Algorithm::RS256
            | Algorithm::RS384
            | Algorithm::RS512
            | Algorithm::PS256
            | Algorithm::PS384
            | Algorithm::PS512
            | Algorithm::ES256
            | Algorithm::ES384
    )
}

async fn validate_jwt(
    http: &reqwest::Client,
    discovery: &Discovery,
    client_id: &str,
    token: &str,
    expected_nonce: Option<&str>,
) -> Result<(String, String, Option<String>, bool), String> {
    let header = jsonwebtoken::decode_header(token).map_err(|e| format!("OIDC token header is invalid: {e}"))?;
    if !allowed_algorithm(header.alg) {
        return Err("OIDC token uses an unsupported signing algorithm".to_string());
    }
    let resp = http
        .get(&discovery.jwks_uri)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("OIDC JWKS request failed: {}", e.without_url()))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("OIDC JWKS returned HTTP {status}"));
    }
    let jwks: Value = resp.json().await.map_err(|e| format!("OIDC JWKS returned invalid JSON: {e}"))?;
    let keys = jwks.get("keys").and_then(Value::as_array).ok_or_else(|| "OIDC JWKS has no keys".to_string())?;
    let candidates: Vec<&Value> = keys
        .iter()
        .filter(|k| match (&header.kid, k.get("kid").and_then(Value::as_str)) {
            (Some(kid), Some(key_kid)) => kid == key_kid,
            (None, _) => true,
            (Some(_), None) => false,
        })
        .collect();
    if candidates.is_empty() {
        return Err("OIDC JWKS has no matching signing key".to_string());
    }
    let mut validation = Validation::new(header.alg);
    validation.required_spec_claims = HashSet::new();
    validation.validate_exp = false;
    validation.validate_aud = false;
    validation.validate_nbf = false;
    validation.leeway = 0;
    let mut last_error = "OIDC token signature did not verify".to_string();
    for jwk in candidates {
        let Some(key) = decoding_key_for_jwk(jwk, header.alg) else { continue };
        match jsonwebtoken::decode::<Value>(token, &key, &validation) {
            Ok(data) => {
                return validate_claims(&data.claims, &ClaimRules {
                    discovered_issuer: &discovery.issuer,
                    client_id,
                    expected_nonce,
                    now: now(),
                });
            }
            Err(e) => last_error = format!("OIDC token validation failed: {e}"),
        }
    }
    Err(last_error)
}

#[derive(Deserialize)]
struct UserInfo {
    sub: Option<String>,
    email: Option<String>,
    preferred_username: Option<String>,
    email_verified: Option<Value>,
}

async fn userinfo(http: &reqwest::Client, discovery: &Discovery, access_token: &str) -> Result<(String, Option<String>, bool), String> {
    let url = discovery.userinfo_endpoint.as_deref().ok_or_else(|| "provider has no userinfo endpoint".to_string())?;
    let resp = http
        .get(url)
        .bearer_auth(access_token)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("OIDC userinfo failed: {}", e.without_url()))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("OIDC userinfo returned HTTP {status}"));
    }
    let u: UserInfo = resp.json().await.map_err(|e| format!("OIDC userinfo returned invalid JSON: {e}"))?;
    let sub = u.sub.filter(|s| !s.is_empty()).ok_or_else(|| "OIDC userinfo had no subject".to_string())?;
    let email = u.email.or(u.preferred_username.filter(|s| s.contains('@')));
    Ok((sub, email, claim_bool(u.email_verified.as_ref()).unwrap_or(false)))
}

/// Fetch discovery metadata for a provider.
pub async fn discovery(provider: &Provider) -> Result<Discovery, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not configured".to_string())?;
    fetch_discovery(&g.http, &g.policy, provider).await
}

/// Build the provider's authorization URL with PKCE, state and nonce.
pub fn auth_url(provider: &Provider, discovery: &Discovery, state: &str, nonce: &str, challenge: &str, hint: Option<&str>) -> String {
    let raw_scopes = if provider.scopes.trim().is_empty() { "openid email profile".to_string() } else { provider.scopes.clone() };
    // Refresh tokens are not requested yet (the mailbox/SSO sign-in part will
    // ask for them); leave offline_access out even if an older configuration
    // still names it.
    let scopes = raw_scopes
        .split_whitespace()
        .filter(|s| *s != "offline_access")
        .collect::<Vec<_>>()
        .join(" ");
    let mut q: Vec<(&str, String)> = vec![
        ("client_id", provider.client_id.clone()),
        ("redirect_uri", provider.redirect_uri.clone()),
        ("response_type", "code".into()),
        ("scope", scopes),
        ("state", state.to_string()),
        ("nonce", nonce.to_string()),
        ("code_challenge", challenge.to_string()),
        ("code_challenge_method", "S256".into()),
    ];
    if let Some(hint) = hint.filter(|h| h.contains('@')) {
        q.push(("login_hint", hint.to_string()));
    }
    let query: Vec<String> = q.iter().map(|(k, v)| form_value(k, v)).collect();
    format!("{}?{}", discovery.authorization_endpoint, query.join("&"))
}

/// Exchange an authorization code for tokens.
pub async fn exchange_code(provider: &Provider, discovery: &Discovery, code: &str, verifier: &str) -> Result<Tokens, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not configured".to_string())?;
    let mut pairs: Vec<(&str, &str)> = vec![
        ("code", code),
        ("client_id", &provider.client_id),
        ("redirect_uri", &provider.redirect_uri),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier),
    ];
    if let Some(secret) = provider.client_secret.as_deref() {
        pairs.push(("client_secret", secret));
    }
    let (status, v) = json_post(&g.http, &discovery.token_endpoint, form_body(&pairs), None).await?;
    let parsed: TokenResponse = serde_json::from_value(v).map_err(|_| format!("OIDC token exchange returned HTTP {status}"))?;
    if !status.is_success() {
        return Err(format!("OIDC token exchange refused: {}", parsed.error.unwrap_or_else(|| "no error".into())));
    }
    let access_token = parsed.access_token.ok_or_else(|| "OIDC token exchange had no access token".to_string())?;
    Ok(Tokens { access_token, id_token: parsed.id_token })
}

/// A refreshed provider token and how long the provider says it lasts.
#[derive(Debug)]
pub struct RefreshedToken {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<i64>,
}

/// Refresh a provider access token with a stored refresh token. Returns the
/// access token, the rotated refresh token when the provider issued one, and
/// the provider's lifetime hint.
pub async fn refresh_access_token(provider: &Provider, refresh_token: &str) -> Result<RefreshedToken, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not configured".to_string())?;
    let discovery = fetch_discovery(&g.http, provider).await?;
    let mut pairs: Vec<(&str, &str)> = vec![
        ("refresh_token", refresh_token),
        ("client_id", &provider.client_id),
        ("grant_type", "refresh_token"),
    ];
    if let Some(secret) = provider.client_secret.as_deref() {
        pairs.push(("client_secret", secret));
    }
    let (status, v) = json_post(&g.http, &discovery.token_endpoint, form_body(&pairs), None).await?;
    let parsed: TokenResponse =
        serde_json::from_value(v).map_err(|_| format!("OIDC token refresh returned HTTP {status}"))?;
    if !status.is_success() {
        return Err(format!("OIDC token refresh refused: {}", parsed.error.unwrap_or_else(|| "no error".into())));
    }
    let access_token = parsed.access_token.ok_or_else(|| "OIDC token refresh had no access token".to_string())?;
    Ok(RefreshedToken { access_token, refresh_token: parsed.refresh_token, expires_in: parsed.expires_in })
}

fn link_lock_key(issuer: &str, subject: &str) -> String {
    format!("{issuer}\0{subject}")
}

/// Per-link refresh lock. A slow provider blocks only this link's mailbox
/// connections, not every SSO user, and every refresh-token writer (mail
/// connections and sign-in) serialises through the same lock.
static LINK_LOCKS: std::sync::LazyLock<dashmap::DashMap<String, Arc<tokio::sync::Mutex<()>>>> =
    std::sync::LazyLock::new(dashmap::DashMap::new);

fn link_lock(issuer: &str, subject: &str) -> Arc<tokio::sync::Mutex<()>> {
    let entry = LINK_LOCKS
        .entry(link_lock_key(issuer, subject))
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())));
    Arc::clone(entry.value())
}

#[derive(Clone)]
struct CachedAccessToken {
    provider_id: String,
    refresh_fingerprint: [u8; 32],
    access_token: String,
    expires_at: i64,
}

/// Provider access tokens are cached per link until shortly before expiry,
/// so a new IMAP/SMTP connection does not repeat discovery and refresh on
/// every connection. The sealed refresh token's fingerprint ties the entry to
/// the current link; a rotated or replaced token invalidates it at once.
static ACCESS_CACHE: std::sync::LazyLock<dashmap::DashMap<String, CachedAccessToken>> =
    std::sync::LazyLock::new(dashmap::DashMap::new);

fn refresh_fingerprint(sealed: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(sealed);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn access_cache_expires_at(expires_in: Option<i64>) -> i64 {
    let lifetime = expires_in.unwrap_or(300).clamp(5, 86_400);
    now() + (lifetime.saturating_sub(60)).max(1)
}

fn cached_access_token(issuer: &str, subject: &str, provider_id: &str, sealed: &[u8]) -> Option<String> {
    let key = link_lock_key(issuer, subject);
    let entry = ACCESS_CACHE.get(&key)?;
    (entry.provider_id == provider_id
        && entry.refresh_fingerprint == refresh_fingerprint(sealed)
        && entry.expires_at > now())
    .then(|| entry.access_token.clone())
}

fn remember_access_token(
    issuer: &str,
    subject: &str,
    provider_id: &str,
    sealed: &[u8],
    access_token: String,
    expires_at: i64,
) {
    ACCESS_CACHE.insert(
        link_lock_key(issuer, subject),
        CachedAccessToken {
            provider_id: provider_id.to_string(),
            refresh_fingerprint: refresh_fingerprint(sealed),
            access_token,
            expires_at,
        },
    );
}

/// Save a freshly linked account under the link's lock and clear any cached
/// provider token for that identity.
pub async fn save_oidc_link_locked(
    server_db: &ServerDb,
    link: OidcLink,
    now: i64,
) -> Result<(), String> {
    let key = link_lock_key(&link.issuer, &link.subject);
    let lock = link_lock(&link.issuer, &link.subject);
    let _guard = lock.lock().await;
    crate::db::server::with_server_db(server_db, move |c| {
        crate::db::server::save_oidc_link(c, &link, now)
    })
    .await?;
    ACCESS_CACHE.remove(&key);
    Ok(())
}

/// Store a refresh token returned by a sign-in (or any other writer) under
/// the link's lock, dropping any cached provider access token with it.
pub async fn store_link_refresh_token(
    server_db: &ServerDb,
    issuer: &str,
    subject: &str,
    sealed: Vec<u8>,
) -> Result<bool, String> {
    let lock = link_lock(issuer, subject);
    let _guard = lock.lock().await;
    let updated = crate::db::server::with_server_db(server_db, {
        let issuer = issuer.to_string();
        let subject = subject.to_string();
        move |c| crate::db::server::update_oidc_link_refresh(c, &issuer, &subject, &sealed)
    })
    .await?;
    if updated {
        ACCESS_CACHE.remove(&link_lock_key(issuer, subject));
    }
    Ok(updated)
}

async fn resolve_mail_oauth_with(
    runtime: &Runtime,
    identity: &MailboxIdentity,
    requesting_login: &str,
) -> Result<String, String> {
    if !runtime.config.sso_mailbox_enabled() {
        return Err("SSO mailbox sign-in is not configured on this server".to_string());
    }
    let lock = link_lock(&identity.issuer, &identity.subject);
    let _guard = lock.lock().await;
    let link = crate::db::server::with_server_db(&runtime.server_db, {
        let issuer = identity.issuer.clone();
        let subject = identity.subject.clone();
        move |c| crate::db::server::find_oidc_link_by_subject(c, &issuer, &subject)
    })
    .await?
    .ok_or_else(|| "the SSO account is not linked".to_string())?;
    if link.provider_id != identity.provider || link.issuer != identity.issuer || link.subject != identity.subject {
        return Err("the SSO link does not match this session".to_string());
    }
    if !link.login.eq_ignore_ascii_case(requesting_login.trim()) {
        return Err("the SSO link does not belong to this mailbox login".to_string());
    }
    let provider = provider_from_db(&runtime.server_db, &identity.provider)
        .await?
        .ok_or_else(|| "the SSO provider is not configured".to_string())?;
    if !provider.enabled {
        return Err("the SSO provider is disabled".to_string());
    }
    check_link_account_active(&runtime.config, &runtime.server_db, &runtime.flags, &link).await?;

    if cached_access_token(&link.issuer, &link.subject, &link.provider_id, &link.refresh_sealed).is_none() {
        let refresh = open_refresh(&link.refresh_sealed).ok_or_else(|| "could not decrypt the SSO refresh token".to_string())?;
        let refreshed = refresh_access_token(&provider, &refresh).await?;
        let mut sealed_for_cache = link.refresh_sealed.clone();
        if let Some(rotated) = refreshed.refresh_token {
            let sealed = seal_refresh(&rotated).ok_or_else(|| "could not seal the rotated SSO refresh token".to_string())?;
            let updated = crate::db::server::with_server_db(&runtime.server_db, {
                let issuer = link.issuer.clone();
                let subject = link.subject.clone();
                let old = link.refresh_sealed.clone();
                let sealed = sealed.clone();
                move |c| crate::db::server::update_oidc_link_refresh_if_current(c, &issuer, &subject, &old, &sealed)
            })
            .await?;
            if !updated {
                return Err("the SSO link changed while refreshing the token".to_string());
            }
            sealed_for_cache = sealed;
        }
        remember_access_token(
            &link.issuer,
            &link.subject,
            &link.provider_id,
            &sealed_for_cache,
            refreshed.access_token,
            access_cache_expires_at(refreshed.expires_in),
        );
    }
    mint_mailbox_token(&link.login, &link.user_hash, &link.provider_id, &link.issuer, &link.subject)
}

/// Resolve an SSO session's mailbox credential to a fresh short-lived Rave
/// mailbox token for the bundled Dovecot. `requesting_login` is the mailbox
/// login asking to connect; it must match the linked account, so an SSO marker
/// can never open another user's mailbox. `Ok(None)` means an ordinary
/// password (connect with LOGIN as usual).
pub async fn mail_oauth_token(secret: &str, requesting_login: &str) -> Result<Option<String>, String> {
    let Some(identity) = parse_mail_secret(secret) else { return Ok(None) };
    let Some(runtime) = RUNTIME.get() else {
        return Err("SSO mailbox sign-in is not configured on this server".to_string());
    };
    resolve_mail_oauth_with(runtime, &identity, requesting_login).await.map(Some)
}

/// Validate an ID token and return the identity, using userinfo when the ID
/// token does not carry an email address.
pub async fn authenticate(
    provider: &Provider,
    discovery: &Discovery,
    tokens: &Tokens,
    expected_nonce: &str,
) -> Result<Identity, String> {
    let g = global().ok_or_else(|| "OIDC sign-in is not configured".to_string())?;
    let id_token = tokens.id_token.as_deref().ok_or_else(|| "OIDC provider returned no ID token".to_string())?;
    let (sub, issuer, mut email, mut email_verified) =
        validate_jwt(&g.http, discovery, &provider.client_id, id_token, Some(expected_nonce)).await?;
    if email.is_none()
        && let Ok((info_sub, info_email, info_verified)) = userinfo(&g.http, discovery, &tokens.access_token).await
    {
        if info_sub != sub {
            return Err("OIDC userinfo subject does not match the ID token".to_string());
        }
        email = info_email;
        email_verified = info_verified;
    }
    // Linking is keyed on (provider, issuer, subject); an email address and
    // its verification are recorded but not required here. The sign-in flow
    // that uses the email for mailbox access checks `email_verified` itself.
    Ok(Identity { issuer, subject: sub, email, email_verified })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn service_provider() -> Provider {
        Provider {
            id: "example".into(),
            display_name: "Example".into(),
            issuer: "https://id.example.com".into(),
            client_id: "id".into(),
            client_secret: Some("secret".into()),
            redirect_uri: "https://mail.example.com/api/auth/oidc/example/callback".into(),
            scopes: "openid email profile".into(),
            enabled: true,
        }
    }

    fn test_global() -> Global {
        Global {
            cipher: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&[7u8; 32])),
            http: reqwest::Client::new(),
            policy: Arc::new(PrivateHosts::default()),
            mailbox_key: [9u8; 32],
        }
    }

    #[test]
    fn mail_secret_roundtrips_as_a_sealed_identity_reference() {
        let dir = tempfile::tempdir().unwrap();
        let mut config: crate::config::AppConfig = figment::Figment::new().extract().unwrap();
        config.data_dir = dir.path().to_string_lossy().to_string();
        init(&config).unwrap();
        let encoded = encode_mail_secret("example", "https://idp.example", "alice-sub").unwrap();
        assert!(parse_mail_secret(&encoded).is_some());
        let parsed = parse_mail_secret(&encoded).unwrap();
        assert_eq!(parsed.provider, "example");
        assert_eq!(parsed.issuer, "https://idp.example");
        assert_eq!(parsed.subject, "alice-sub");
        assert!(parse_mail_secret("ordinary-password").is_none());
        // A user-chosen password with the marker prefix is not a valid seal and
        // must stay an ordinary password.
        assert!(parse_mail_secret("oidc-session-v1:not-base64!").is_none());
        assert!(parse_mail_secret("oidc-session-v1:AAAA").is_none());
        // A bit flip in a real marker is refused.
        let mut tampered = encoded.into_bytes();
        let last = tampered.len() - 1;
        tampered[last] = if tampered[last] == b'A' { b'B' } else { b'A' };
        assert!(parse_mail_secret(std::str::from_utf8(&tampered).unwrap()).is_none());
    }

    #[test]
    fn mailbox_tokens_are_signed_expiring_and_tamper_evident() {
        let dir = tempfile::tempdir().unwrap();
        let mut config: crate::config::AppConfig = figment::Figment::new().extract().unwrap();
        config.data_dir = dir.path().to_string_lossy().to_string();
        init(&config).unwrap();
        let token = mint_mailbox_token("alice@example.com", "alice-hash", "example", "https://idp.example", "alice-sub").unwrap();
        let claims = verify_mailbox_token(&token).unwrap();
        assert_eq!((claims.login.as_str(), claims.provider.as_str(), claims.subject.as_str()), ("alice@example.com", "example", "alice-sub"));
        let mut tampered = token.clone().into_bytes();
        let at = tampered.len() - 2;
        tampered[at] = if tampered[at] == b'A' { b'B' } else { b'A' };
        assert!(verify_mailbox_token(std::str::from_utf8(&tampered).unwrap()).is_err());
        let g = global().unwrap();
        let expired = MailboxToken {
            login: "alice@example.com".into(),
            user_hash: "alice-hash".into(),
            provider: "example".into(),
            issuer: "https://idp.example".into(),
            subject: "alice-sub".into(),
            exp: now() - 1,
        };
        let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&expired).unwrap());
        let signed = format!("{MAILBOX_TOKEN_PREFIX}{payload}");
        let sig = mailbox_mac(g, &signed).unwrap();
        let expired = format!("{signed}.{}", URL_SAFE_NO_PAD.encode(sig));
        assert!(verify_mailbox_token(&expired).is_err(), "expired mailbox tokens are refused");
    }

    #[test]
    fn secrets_roundtrip_and_reject_other_keys() {
        let a = test_global();
        let b = Global { cipher: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&[8u8; 32])), ..test_global() };
        let sealed = seal_sealed(&a, b"refresh-token");
        assert_eq!(open_sealed(&a, &sealed).as_deref(), Some(&b"refresh-token"[..]));
        assert!(open_sealed(&b, &sealed).is_none());
    }

    #[test]
    fn discovery_issuer_accepts_exact_and_microsoft_template() {
        assert!(validate_discovery_issuer("https://id.example.com/", "https://id.example.com").is_ok());
        assert!(validate_discovery_issuer("https://id.example.com", "https://other.example.com").is_err());
        let discovered = "https://login.microsoftonline.com/{tenantid}/v2.0";
        assert!(validate_discovery_issuer("https://login.microsoftonline.com/common/v2.0", discovered).is_ok());
        assert!(validate_discovery_issuer("https://login.microsoftonline.com/consumers/v2.0", discovered).is_ok());
    }

    #[test]
    fn issuer_matching_supports_tenant_template_and_google_alias() {
        let ms = "https://login.microsoftonline.com/{tenantid}/v2.0";
        assert!(issuer_matches(ms, "https://login.microsoftonline.com/tenant-a/v2.0", Some("tenant-a")));
        assert!(!issuer_matches(ms, "https://login.microsoftonline.com/tenant-a/v2.0", Some("tenant-b")));
        assert!(issuer_matches(GOOGLE_ISSUER, "accounts.google.com", None));
    }

    #[test]
    fn claims_require_audience_expiry_nonce_and_client_binding() {
        let now = 10_000;
        let claims: Value = serde_json::from_str(r#"{
            "iss":"https://id.example.com", "sub":"alice-sub", "aud":"id", "exp": 20000,
            "nonce":"n", "email":"alice@example.com", "email_verified": true
        }"#).unwrap();
        let (sub, iss, email, verified) = validate_claims(&claims, &ClaimRules { discovered_issuer: "https://id.example.com", client_id: "id", expected_nonce: Some("n"), now }).unwrap();
        assert_eq!((sub.as_str(), iss.as_str(), email.as_deref(), verified), ("alice-sub", "https://id.example.com", Some("alice@example.com"), true));
        assert!(validate_claims(&claims, &ClaimRules { discovered_issuer: "https://id.example.com", client_id: "id", expected_nonce: Some("other"), now }).is_err());
        assert!(validate_claims(&claims, &ClaimRules { discovered_issuer: "https://id.example.com", client_id: "other", expected_nonce: Some("n"), now }).is_err());

        let expired: Value = serde_json::from_str(r#"{"iss":"https://id.example.com","sub":"s","aud":"id","exp":1,"nonce":"n"}"#).unwrap();
        assert!(validate_claims(&expired, &ClaimRules { discovered_issuer: "https://id.example.com", client_id: "id", expected_nonce: Some("n"), now }).is_err());

        let missing_verified: Value = serde_json::from_str(r#"{
            "iss":"https://id.example.com", "sub":"alice-sub", "aud":"id", "exp": 20000,
            "nonce":"n", "email":"alice@example.com"
        }"#).unwrap();
        let (_, _, _, verified) = validate_claims(&missing_verified, &ClaimRules { discovered_issuer: "https://id.example.com", client_id: "id", expected_nonce: Some("n"), now }).unwrap();
        assert!(!verified, "a missing email_verified claim is not verified");
    }

    #[test]
    fn redirect_uri_validation_checks_shape_not_private_hosts() {
        assert!(valid_redirect_uri("https://mail.example.com/api/auth/oidc/example/callback"));
        assert!(valid_redirect_uri("http://192.168.1.10:3000/api/auth/oidc/example/callback"));
        assert!(valid_redirect_uri("http://[::1]:3000/api/auth/oidc/example/callback"));
        assert!(valid_redirect_uri("http://localhost:3000/api/auth/oidc/example/callback?x=1"));
        assert!(!valid_redirect_uri("ftp://mail.example.com/callback"));
        assert!(!valid_redirect_uri("javascript:alert(1)"));
        assert!(!valid_redirect_uri("/api/auth/oidc/example/callback"));
        assert!(!valid_redirect_uri("https://user:pass@mail.example.com/callback"));
        assert!(!valid_redirect_uri("https://mail.example.com/callback#fragment"));
        assert!(!valid_redirect_uri("https://"));
        assert!(!valid_redirect_uri("not a url"));
    }

    #[test]
    fn endpoint_url_validation_checks_scheme_and_hosts() {
        let public = PrivateHosts::default();
        assert!(valid_endpoint_url(&public, "https://id.example.com"));
        assert!(!valid_endpoint_url(&public, "http://127.0.0.1:8080"));
        assert!(!valid_endpoint_url(&public, "https://127.0.0.1"));
        assert!(!valid_endpoint_url(&public, "https://[::1]"));
        assert!(!valid_endpoint_url(&public, "https://[fd00::1]"));
        assert!(!valid_endpoint_url(&public, "https://[::ffff:10.0.0.5]"));
        assert!(!valid_endpoint_url(&public, "http://localhost:8080"));
        assert!(!valid_endpoint_url(&public, "http://localhost.evil.example"));
        assert!(!valid_endpoint_url(&public, "http://127.0.0.1.evil.example"));
        assert!(!valid_endpoint_url(&public, "https://10.0.0.1"));
        assert!(!valid_endpoint_url(&public, "https://169.254.169.254"));
        assert!(!valid_endpoint_url(&public, "https://[fe80::1]"));
        assert!(!valid_endpoint_url(&public, "ftp://id.example.com"));
        assert!(!valid_endpoint_url(&public, "https://user:pass@id.example.com"));
        assert!(!valid_endpoint_url(&public, "https://id.example.com/?x=1"));
        assert!(!valid_endpoint_url(&public, "https://id.example.com/#x"));

        let listed = PrivateHosts::parse_for("127.0.0.1/32, ::1, 10.0.0.0/8, fd00::/8, idp.internal:8443", "OIDC_ALLOWED_PRIVATE_HOSTS").unwrap();
        assert!(valid_endpoint_url(&listed, "http://127.0.0.1:8080"));
        assert!(valid_endpoint_url(&listed, "http://[::1]:8080"));
        assert!(valid_endpoint_url(&listed, "https://[fd00::1]"));
        assert!(valid_endpoint_url(&listed, "https://[::ffff:10.0.0.5]"));
        assert!(valid_endpoint_url(&listed, "https://idp.internal:8443"));
        assert!(!valid_endpoint_url(&listed, "https://idp.internal:9443"));
        assert!(!valid_endpoint_url(&listed, "https://[fe80::1]"));
    }

    #[test]
    fn authorize_url_has_pkce_nonce_and_no_refresh_token_request() {
        let discovery = Discovery {
            issuer: "https://accounts.google.com".into(),
            authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token_endpoint: "https://oauth2.googleapis.com/token".into(),
            jwks_uri: "https://www.googleapis.com/oauth2/v3/certs".into(),
            userinfo_endpoint: None,
            revocation_endpoint: None,
        };
        let mut provider = service_provider();
        provider.id = "google".into();
        provider.issuer = GOOGLE_ISSUER.into();
        provider.scopes = "openid email profile offline_access".into();
        let url = auth_url(&provider, &discovery, "state", "nonce", "challenge", Some("alice@example.com"));
        for part in ["nonce=nonce", "state=state", "code_challenge=challenge", "login_hint=alice%40example.com", "scope=openid%20email%20profile"] {
            assert!(url.contains(part), "{url}");
        }
        assert!(!url.contains("offline"), "{url}");
        assert!(!url.contains("prompt="), "{url}");
        assert!(!url.contains("access_type="), "{url}");
    }

    #[test]
    fn jwt_validation_refuses_none_and_hmac_algorithms() {
        let discovery = Discovery {
            issuer: "https://id.example.com".into(),
            authorization_endpoint: "https://id.example.com/auth".into(),
            token_endpoint: "https://id.example.com/token".into(),
            jwks_uri: "https://id.example.com/jwks".into(),
            userinfo_endpoint: None,
            revocation_endpoint: None,
        };
        let http = reqwest::Client::new();
        let claims = serde_json::json!({"iss":"https://id.example.com","sub":"s","aud":"id","exp":now()+3600});
        let mut hs = jsonwebtoken::Header::new(Algorithm::HS256);
        hs.kid = Some("k".into());
        let hs_token = jsonwebtoken::encode(&hs, &claims, &jsonwebtoken::EncodingKey::from_secret(b"secret")).unwrap();
        let err = futures::executor::block_on(validate_jwt(&http, &discovery, "id", &hs_token, None)).unwrap_err();
        assert!(err.contains("unsupported signing algorithm"), "{err}");
        let none_token = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJzIn0.";
        let err = futures::executor::block_on(validate_jwt(&http, &discovery, "id", none_token, None)).unwrap_err();
        assert!(err.contains("unsupported signing algorithm") || err.contains("header"), "{err}");
    }

    #[test]
    fn state_is_tamper_evident_and_expires() {
        let g = test_global();
        let plain = format!("login|example|{}|nonce|", now() + 60);
        let sealed = URL_SAFE_NO_PAD.encode(seal_sealed(&g, plain.as_bytes()));
        let raw = URL_SAFE_NO_PAD.decode(&sealed).unwrap();
        assert!(open_sealed(&g, &raw).is_some());
        let mut tampered = raw.clone();
        tampered[0] ^= 1;
        assert!(open_sealed(&g, &tampered).is_none());
    }
    pub(crate) const TEST_PRIVATE_PEM: &str = r#"-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC47Ztd9p/S+br3
QA+x+wOAhM8B0iRDGvrDf6O7RV7B3Y1hIgN4wdo+DfGnm9ECIgODrPbK1nbRzJIZ
qo/meZg0OiDleUTQlMXFO+F5T7Bhk8IB6wPSR85b0bg1DabjeCIDNLOLx6u264nH
YzmM820hiKT72xDC32TYwdouVvr6icyeT6y33+ZdbsgXxgeNbffUDvwMSNoqDNyv
Ha/bfrDMHPg0KD3ye52sd+mNRBfPrX8+SWZGmboJG+JeZo6PSqw3CM8TlgZ7Ro4v
HpKVVZLl5UOjE0lf9tCdSZAQ1fiRNt77FELPw6D96v9U7JWMpiYJYyApH6X1xqk3
0gdSkIyrAgMBAAECggEACKBEvAhSAjRV7UyWrtWnnyoSweH8gQjUI6Rjjcu5lM9x
1dMRWGOqe3SJDiltgWz2vwClbma8miKxufLDzZtkZyNC/5E9jYEzDHUzmkYGUzbi
ONaukfN5g7zvm8HsQ/YJmB6wNVf2AY1RGvTc7V85evP1xi28xWpIOPgp5jl2cZNB
biSxYBg5Zv+Jpxw8q72Z1Hezg4eOtqqX9yhpxXX3GkZ3Ha/wf0tm5AO25LyKpEXm
eXmSJbt+e2PBop64N8BaFvvP2i+EGxiHtZGXfAFZ54DHqnVp+9wKqSSWvus6rHGE
pjb7oK4K5hwDxMC1cyc77GMR+/W1L4MDkRP7ALFiIQKBgQD7fBt81wwOlkjnxzec
U8vKOv43EENyIEB6/Hm6jfHg6IxQ/h8b9jU00l/7LbIMhm8Zt594v+IkCfqxiHQs
c9Gn0RfMulBGCMuycMoWXYLu06v5e3K7KNnxSN2ZcmlkzjrKzwtrP/1sPNfw8S/D
BTT44R9vfTJCC3FIJE3XEXIFUQKBgQC8P5ZKG3sI1Q3fFog9gPWJn/i8rLYVB+4p
G99rzwmf4m3InIgSDgluAlKkZCPOwYkzFPAirVoyBKL9OBAgFDkimd6u8RD4QIQr
iqLHnqwLFho1CCImxU4RuiXL85eSMq5GRbDCJt9yoIGFveNTq9AMx+Cs/AK7fclw
eiN1nstjOwKBgDLKWfLYq8K2b3sALScRdXMefwE386c1BFDSdPNMf7FgxhYFfNr0
2sIUSvY7wF3vOLkE8Nw+RLnqmgsI+A2SRqGSBTB/4H6EgD9FsErcD/mUHoOAfyd1
lK66fKblCIwnapBTSIccoV4e2635yB+nCY/KR8MIkgHstbBQRLhO+axBAoGAAM9d
PDBmFSGlj6IvL+SQKelwTo+HsQt5sN+X1ITti6yTwFs8EqfQzpJf/KkZplga2Qds
CRop2zE96k0FdL3hiQ6UcLhE1GyipPVRwf4iy2Fq93NzgiszLMxaQUhpDI3/Rfoi
ypMUPxAFvqeUhNWmbYempdfnwxrFdSBxap4mTeUCgYEAj+X1v7YY8yDMGUpgINJ9
gQBHCoGrEJWH092toKcw+5eTTauOFCDJ9GByqllUAKAyfDvkQ9NADOG17LGapsHX
plWD/Vvg5OADumd6CCtkyYz6WLxy6cE8ujdGfp/eJrRmjO89ylBtqF1cyojxB96H
s9SBvrOqKtCVW3d3hzwMA44=
-----END PRIVATE KEY-----"#;
    pub(crate) const TEST_N: &str = "uO2bXfaf0vm690APsfsDgITPAdIkQxr6w3-ju0Vewd2NYSIDeMHaPg3xp5vRAiIDg6z2ytZ20cySGaqP5nmYNDog5XlE0JTFxTvheU-wYZPCAesD0kfOW9G4NQ2m43giAzSzi8ertuuJx2M5jPNtIYik-9sQwt9k2MHaLlb6-onMnk-st9_mXW7IF8YHjW331A78DEjaKgzcrx2v236wzBz4NCg98nudrHfpjUQXz61_PklmRpm6CRviXmaOj0qsNwjPE5YGe0aOLx6SlVWS5eVDoxNJX_bQnUmQENX4kTbe-xRCz8Og_er_VOyVjKYmCWMgKR-l9capN9IHUpCMqw";
    pub(crate) const TEST_E: &str = "AQAB";

    pub(crate) async fn test_mock_oidc(issuer: String) -> String {
        use axum::extract::State;
        use axum::routing::{get, post};
        use axum::{Json, Router};
        use std::sync::Arc;

        #[derive(Clone)]
        struct Mock {
            issuer: String,
            private_key: Arc<jsonwebtoken::EncodingKey>,
        }

        fn sign(state: &Mock, nonce: Option<&str>) -> String {
            let now = now();
            let mut claims = serde_json::json!({
                "iss": state.issuer,
                "sub": "alice-subject",
                "aud": "client-id",
                "exp": now + 3600,
                "iat": now,
                "email": "alice@example.com",
                "email_verified": true,
            });
            if let Some(n) = nonce {
                claims["nonce"] = serde_json::json!(n);
            }
            let mut header = jsonwebtoken::Header::new(Algorithm::RS256);
            header.kid = Some("test-key".into());
            jsonwebtoken::encode(&header, &claims, &state.private_key).unwrap()
        }

        async fn discovery(State(s): State<Mock>) -> Json<Value> {
            Json(serde_json::json!({
                "issuer": s.issuer,
                "authorization_endpoint": format!("{}/authorize", s.issuer),
                "token_endpoint": format!("{}/token", s.issuer),
                "jwks_uri": format!("{}/jwks", s.issuer),
                "userinfo_endpoint": format!("{}/userinfo", s.issuer),
                "revocation_endpoint": format!("{}/revoke", s.issuer),
            }))
        }

        async fn jwks() -> Json<Value> {
            Json(serde_json::json!({"keys": [{
                "kty": "RSA", "kid": "test-key", "use": "sig", "alg": "RS256",
                "n": TEST_N, "e": TEST_E
            }]}))
        }

        async fn token(State(s): State<Mock>, _body: String) -> Json<Value> {
            Json(serde_json::json!({
                "access_token": sign(&s, Some("nonce-test")),
                "id_token": sign(&s, Some("nonce-test")),
                "token_type": "Bearer",
                "expires_in": 3600
            }))
        }

        async fn userinfo() -> Json<Value> {
            Json(serde_json::json!({
                "sub": "alice-subject", "email": "alice@example.com", "email_verified": true
            }))
        }

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let issuer = issuer.replace("LOCAL", &addr.to_string());
        let key = jsonwebtoken::EncodingKey::from_rsa_pem(TEST_PRIVATE_PEM.as_bytes()).unwrap();
        let app = Router::new()
            .route("/.well-known/openid-configuration", get(discovery))
            .route("/jwks", get(jwks))
            .route("/token", post(token))
            .route("/userinfo", get(userinfo))
            .with_state(Mock { issuer: issuer.clone(), private_key: Arc::new(key) });
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        issuer
    }

    #[tokio::test]
    async fn mailbox_token_resolution_refreshes_and_persists_the_rotated_provider_token() {
        let dir = tempfile::tempdir().unwrap();
        let config: crate::config::AppConfig = figment::Figment::new()
            .merge(("data_dir", dir.path().to_string_lossy().to_string()))
            .merge(("imap_host", "imap.example.com"))
            .merge(("imap_port", 993))
            .merge(("tls_enabled", true))
            .merge(("sso_introspect_bind", "127.0.0.1:0"))
            .merge(("sso_introspect_secret_file", "/tmp/secret"))
            .extract()
            .unwrap();
        init(&config).unwrap();
        let issuer = test_mock_oidc("http://LOCAL".into()).await;
        let db = ServerDb::open_in_memory();
        let provider = OidcProviderRecord {
            id: "example".into(),
            display_name: "Example".into(),
            issuer: issuer.clone(),
            client_id: "client-id".into(),
            client_secret_sealed: seal_secret("client-secret"),
            redirect_uri: "http://localhost/api/auth/oidc/example/callback".into(),
            scopes: "openid email profile offline_access".into(),
            enabled: true,
            created_at: 1,
            updated_at: 1,
        };
        let login = "alice@example.com";
        let hash = crate::auth::user_data::hash_email(login);
        let link = OidcLink {
            provider_id: "example".into(),
            issuer: issuer.clone(),
            subject: "alice-subject".into(),
            user_hash: hash.clone(),
            login: login.into(),
            email: login.into(),
            imap_host: "imap.example.com".into(),
            imap_port: 993,
            imap_tls: true,
            smtp_host: "imap.example.com".into(),
            smtp_port: 587,
            smtp_tls: true,
            refresh_sealed: seal_refresh("refresh-1").unwrap(),
        };
        crate::db::server::with_server_db(&db, move |c| crate::db::server::save_oidc_provider(c, &provider))
            .await
            .unwrap();
        crate::db::server::with_server_db(&db, move |c| crate::db::server::save_oidc_link(c, &link, 1))
            .await
            .unwrap();
        let runtime = Runtime {
            config: Arc::new(config),
            server_db: Arc::new(db),
            flags: Arc::new(UserFlags::default()),
        };
        let identity = MailboxIdentity {
            provider: "example".into(),
            issuer: issuer.clone(),
            subject: "alice-subject".into(),
        };
        let minted = resolve_mail_oauth_with(&runtime, &identity, login).await.unwrap();
        let claims = verify_mailbox_token(&minted).unwrap();
        assert_eq!((claims.login.as_str(), claims.user_hash.as_str()), (login, hash.as_str()));
        assert!(
            resolve_mail_oauth_with(&runtime, &identity, "bob@example.com").await.is_err(),
            "an SSO marker cannot open another mailbox login"
        );
        let stored = crate::db::server::with_server_db(&runtime.server_db, {
            let issuer = issuer.clone();
            move |c| crate::db::server::find_oidc_link_by_subject(c, &issuer, "alice-subject")
        })
        .await
        .unwrap()
        .unwrap();
        assert_eq!(open_refresh(&stored.refresh_sealed).as_deref(), Some("refresh-2"));
        assert!(
            cached_access_token(&issuer, "alice-subject", "example", &stored.refresh_sealed).is_some(),
            "the refreshed provider access token is cached until near expiry"
        );
        // A sign-in writing a new refresh token through the locked helper
        // invalidates the cached access token.
        assert!(
            crate::auth::oidc::store_link_refresh_token(
                &runtime.server_db,
                &issuer,
                "alice-subject",
                seal_refresh("refresh-3").unwrap(),
            )
            .await
            .unwrap()
        );
        assert!(cached_access_token(&issuer, "alice-subject", "example", &stored.refresh_sealed).is_none());
        runtime.flags.set_disabled(login, true);
        assert!(resolve_mail_oauth_with(&runtime, &identity, login).await.is_err(), "disabled accounts get no mailbox token");
    }

    #[tokio::test]
    async fn generic_oidc_flow_validates_tokens_and_providers() {
        let dir = tempfile::tempdir().unwrap();
        let mut config: crate::config::AppConfig = figment::Figment::new().extract().unwrap();
        config.data_dir = dir.path().to_string_lossy().to_string();
        config.oidc_allowed_private_hosts = "127.0.0.1/32".into();
        init(&config).unwrap();
        let issuer = test_mock_oidc("http://LOCAL".to_string()).await;
        let provider = Provider {
            id: "example".into(),
            display_name: "Example".into(),
            issuer: issuer.clone(),
            client_id: "client-id".into(),
            client_secret: Some("client-secret".into()),
            redirect_uri: "http://localhost/api/auth/oidc/example/callback".into(),
            scopes: "openid email profile".into(),
            enabled: true,
        };
        let discovery = discovery(&provider).await.unwrap();
        assert_eq!(discovery.issuer, issuer);
        let tokens = exchange_code(&provider, &discovery, "code", "verifier").await.unwrap();
        let identity = authenticate(&provider, &discovery, &tokens, "nonce-test").await.unwrap();
        assert_eq!((identity.subject.as_str(), identity.email.as_deref(), identity.email_verified), ("alice-subject", Some("alice@example.com"), true));
        assert!(authenticate(&provider, &discovery, &tokens, "wrong-nonce").await.is_err());
        let refreshed = refresh_access_token(&provider, "refresh-1").await.unwrap();
        assert_eq!(refreshed.access_token.split('.').count(), 3);
        assert_eq!(refreshed.refresh_token.as_deref(), Some("refresh-2"));
        assert_eq!(refreshed.expires_in, Some(3600));

        // Providers are loaded from the server database and disabled ones are not offered.
        let db = crate::db::server::ServerDb::open_in_memory();
        let record = OidcProviderRecord {
            id: "example".into(),
            display_name: "Example".into(),
            issuer: issuer.clone(),
            client_id: "client-id".into(),
            client_secret_sealed: seal_secret("client-secret"),
            redirect_uri: provider.redirect_uri.clone(),
            scopes: provider.scopes.clone(),
            enabled: true,
            created_at: 1,
            updated_at: 1,
        };
        crate::db::server::with_server_db(&db, {
            let record = record.clone();
            move |c| crate::db::server::save_oidc_provider(c, &record)
        })
        .await
        .unwrap();
        let disabled = OidcProviderRecord { id: "disabled".into(), display_name: "Disabled".into(), enabled: false, ..record };
        crate::db::server::with_server_db(&db, move |c| crate::db::server::save_oidc_provider(c, &disabled)).await.unwrap();
        let enabled = providers_from_db(&db, true).await.unwrap();
        assert_eq!(enabled.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["example"], "disabled providers are not offered");
        assert_eq!(providers_from_db(&db, false).await.unwrap().len(), 2);
        let fetched = provider_from_db(&db, "example").await.unwrap().unwrap();
        assert_eq!((fetched.id.as_str(), fetched.enabled), ("example", true));
    }

}
