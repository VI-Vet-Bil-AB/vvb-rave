//! Public OpenPGP key servers asked for a recipient's key when WKD has none
//! (`PGP_KEYSERVERS`). Only servers that publish verified addresses are
//! known: keys.openpgp.org (VKS API) and the Mailvelope key server (its REST
//! API). The server asks them, never the browser; the browser still checks
//! that a key it gets carries the address before using it.

use url::Url;

/// A key server Rave knows how to ask.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyServer {
    /// keys.openpgp.org: `GET /vks/v1/by-email/<email>`, an armored key or 404.
    OpenPgp,
    /// keys.mailvelope.com: `GET /api/v1/key?email=<email>`, JSON with
    /// `publicKeyArmored`, or 404.
    Mailvelope,
}

impl KeyServer {
    /// The host name, also what the browser shows as where a key came from.
    pub fn name(self) -> &'static str {
        match self {
            KeyServer::OpenPgp => "keys.openpgp.org",
            KeyServer::Mailvelope => "keys.mailvelope.com",
        }
    }

    fn from_entry(entry: &str) -> Option<Self> {
        let e = entry.trim().to_ascii_lowercase();
        let e = e.strip_prefix("https://").unwrap_or(&e);
        let e = e.trim_end_matches('/');
        match e {
            "keys.openpgp.org" | "openpgp" => Some(KeyServer::OpenPgp),
            "keys.mailvelope.com" | "mailvelope" => Some(KeyServer::Mailvelope),
            _ => None,
        }
    }

    /// The lookup URL for `email` (already checked by [`valid_email`]).
    pub fn lookup_url(self, email: &str) -> Url {
        match self {
            KeyServer::OpenPgp => {
                let mut url = Url::parse("https://keys.openpgp.org/vks/v1/by-email/")
                    .expect("fixed URL parses");
                // One path segment, `@` and everything else percent-encoded.
                let encoded: String = url::form_urlencoded::byte_serialize(email.as_bytes()).collect();
                url.set_path(&format!("/vks/v1/by-email/{encoded}"));
                url
            }
            KeyServer::Mailvelope => {
                let mut url = Url::parse("https://keys.mailvelope.com/api/v1/key").expect("fixed URL parses");
                url.query_pairs_mut().append_pair("email", email);
                url
            }
        }
    }

    /// The armored key in a successful (2xx) answer, or None when there is
    /// none or it is not what this server sends.
    pub fn armored_key(self, body: &[u8]) -> Option<String> {
        let armored = match self {
            KeyServer::OpenPgp => String::from_utf8(body.to_vec()).ok()?,
            KeyServer::Mailvelope => {
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Answer {
                    public_key_armored: String,
                }
                serde_json::from_slice::<Answer>(body).ok()?.public_key_armored
            }
        };
        let armored = armored.trim();
        (armored.starts_with("-----BEGIN PGP PUBLIC KEY BLOCK-----")
            && armored.contains("-----END PGP PUBLIC KEY BLOCK-----"))
        .then(|| armored.to_string())
    }
}

/// `PGP_KEYSERVERS`: a comma-separated list of key server names, asked in
/// that order. Empty or `off` (also `none`, `false`) asks none. An unknown
/// name is an error (Rave stops at start rather than silently ask nobody).
pub fn parse_list(value: &str) -> Result<Vec<KeyServer>, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || ["off", "none", "false"].iter().any(|o| trimmed.eq_ignore_ascii_case(o)) {
        return Ok(Vec::new());
    }
    let mut servers = Vec::new();
    for entry in trimmed.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let server = KeyServer::from_entry(entry).ok_or_else(|| {
            format!("PGP_KEYSERVERS: unknown key server `{entry}` (known: keys.openpgp.org, keys.mailvelope.com, or off)")
        })?;
        if !servers.contains(&server) {
            servers.push(server);
        }
    }
    Ok(servers)
}

/// A plain address worth sending to a key server: one `@`, both sides
/// non-empty, no whitespace or control characters, at most 254 bytes.
pub fn valid_email(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else { return false };
    !local.is_empty()
        && !domain.is_empty()
        && !domain.contains('@')
        && domain.contains('.')
        && email.len() <= 254
        && !email.chars().any(|c| c.is_whitespace() || c.is_control())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmDMEZ...\n-----END PGP PUBLIC KEY BLOCK-----\n";

    #[test]
    fn list_parses_names_urls_and_off() {
        assert_eq!(parse_list("keys.openpgp.org").unwrap(), vec![KeyServer::OpenPgp]);
        assert_eq!(
            parse_list(" https://keys.mailvelope.com/ , Keys.OpenPGP.org").unwrap(),
            vec![KeyServer::Mailvelope, KeyServer::OpenPgp]
        );
        assert_eq!(parse_list("openpgp,openpgp,mailvelope").unwrap(), vec![KeyServer::OpenPgp, KeyServer::Mailvelope]);
        for off in ["", "  ", "off", "OFF", "none", "false"] {
            assert!(parse_list(off).unwrap().is_empty(), "{off:?} asks none");
        }
    }

    #[test]
    fn list_refuses_unknown_servers() {
        for bad in ["keyserver.ubuntu.com", "https://evil.example", "keys.openpgp.org,pgp.mit.edu", "http://keys.openpgp.org"] {
            assert!(parse_list(bad).is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn openpgp_url_encodes_the_address_in_one_segment() {
        let url = KeyServer::OpenPgp.lookup_url("a+b/../x@example.com");
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("keys.openpgp.org"));
        assert_eq!(url.path(), "/vks/v1/by-email/a%2Bb%2F..%2Fx%40example.com");
        assert!(url.query().is_none() && url.port().is_none());
        assert_eq!(
            KeyServer::OpenPgp.lookup_url("alice@example.com").as_str(),
            "https://keys.openpgp.org/vks/v1/by-email/alice%40example.com"
        );
    }

    #[test]
    fn mailvelope_url_puts_the_address_in_the_query() {
        let url = KeyServer::Mailvelope.lookup_url("a&b@example.com");
        assert_eq!(url.host_str(), Some("keys.mailvelope.com"));
        assert_eq!(url.path(), "/api/v1/key");
        assert_eq!(url.query(), Some("email=a%26b%40example.com"));
    }

    #[test]
    fn openpgp_answer_is_the_armored_key() {
        assert_eq!(KeyServer::OpenPgp.armored_key(KEY.as_bytes()).as_deref(), Some(KEY.trim()));
        assert!(KeyServer::OpenPgp.armored_key(b"<html>not found</html>").is_none());
        assert!(KeyServer::OpenPgp.armored_key(b"-----BEGIN PGP PRIVATE KEY BLOCK-----\n-----END PGP PRIVATE KEY BLOCK-----").is_none());
        assert!(KeyServer::OpenPgp.armored_key(&[0xff, 0xfe]).is_none());
    }

    #[test]
    fn mailvelope_answer_is_json_with_the_key() {
        let body = serde_json::json!({
            "keyId": "48e02ed4450e1beb",
            "userIds": [{ "email": "alice@example.com", "verified": true }],
            "publicKeyArmored": KEY,
        })
        .to_string();
        assert_eq!(KeyServer::Mailvelope.armored_key(body.as_bytes()).as_deref(), Some(KEY.trim()));
        assert!(KeyServer::Mailvelope.armored_key(b"Key not found").is_none());
        assert!(KeyServer::Mailvelope.armored_key(br#"{"publicKeyArmored":"hello"}"#).is_none());
        // Mailvelope's JSON is not taken as a VKS answer, nor the reverse.
        assert!(KeyServer::OpenPgp.armored_key(body.as_bytes()).is_none());
        assert!(KeyServer::Mailvelope.armored_key(KEY.as_bytes()).is_none());
    }

    #[test]
    fn addresses_are_checked_before_asking() {
        assert!(valid_email("alice@example.com"));
        assert!(valid_email("a+tag@sub.example.org"));
        for bad in ["", "alice", "@example.com", "alice@", "a@b@example.com", "a b@example.com", "a@example.com\n", "a@localhost"] {
            assert!(!valid_email(bad), "{bad:?} must be refused");
        }
        assert!(!valid_email(&format!("{}@example.com", "a".repeat(250))));
    }
}
