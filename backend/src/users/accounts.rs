//! Users in the user directory: one request run against it (the command
//! configured as `USER_DIRECTORY_COMMAND`), a login as it keeps them, and the
//! data directories a login has. For the administrators' routes
//! (`routes::admin`), deleting and listing users, and shared mailboxes.

use std::time::Duration;

use crate::auth::password_change::{self, ChangeError};
use crate::config::AppConfig;
use crate::db::server;
use crate::routes::AppServices;

fn helper_timeout(config: &AppConfig) -> Duration {
    Duration::from_secs(config.password_change_timeout_secs)
}

/// Run one request against the user directory (the command is there: the
/// admin guard checked, or the purge job's context).
pub(crate) async fn directory(config: &AppConfig, input: serde_json::Value) -> Result<String, ChangeError> {
    let command = config.user_directory_command.as_deref().unwrap_or_default();
    password_change::run_request(command, &input, helper_timeout(config)).await
}

/// The login from a request, as the directory keeps it: trimmed, lower case,
/// nothing that could break a line of it (the helper checks the rest).
/// `None` when it is not a valid login.
pub(crate) fn clean_login(raw: &str) -> Option<String> {
    let login = raw.trim().to_lowercase();
    if login.is_empty() || login.len() > 254 || login.chars().any(|c| c == ':' || c == '/' || c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(login)
}

/// The user's data directories: the one LOGIN_CASE gives first, then those
/// of other spellings the server database has seen.
pub(crate) async fn user_hashes(services: &AppServices, login: &str) -> Vec<String> {
    hashes_of(&services.config, &services.server_db, login).await
}

/// [`user_hashes`] with only the configuration and the server database.
pub(crate) async fn hashes_of(config: &AppConfig, server_db: &server::ServerDb, login: &str) -> Vec<String> {
    let l = login.to_string();
    let known = server::with_server_db(server_db, move |c| server::hashes_for_login(c, &l)).await.unwrap_or_default();
    // Every directory on disk that could be the login's (another spelling's
    // too), so deleting the user leaves none for a later user of the login.
    let on_disk = crate::users::login_case::existing_dirs(config, server_db, login).await.unwrap_or_default();
    let mut hashes = vec![config.user_hash(login)];
    for h in known.into_iter().chain(on_disk) {
        if !hashes.contains(&h) {
            hashes.push(h);
        }
    }
    hashes
}
