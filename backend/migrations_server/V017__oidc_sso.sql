-- Generic OpenID Connect SSO: provider configurations managed in the web UI
-- and links from an OIDC subject to an existing Rave account. Linking happens
-- only from an authenticated session; a login never creates a row here.
CREATE TABLE IF NOT EXISTS oidc_providers (
    id                   TEXT PRIMARY KEY,
    display_name         TEXT NOT NULL,
    issuer               TEXT NOT NULL,
    client_id            TEXT NOT NULL,
    client_secret_sealed BLOB,
    redirect_uri         TEXT NOT NULL,
    scopes               TEXT NOT NULL,
    enabled              INTEGER NOT NULL DEFAULT 1,
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oidc_links (
    provider_id      TEXT NOT NULL,
    issuer           TEXT NOT NULL,
    subject          TEXT NOT NULL,
    user_hash        TEXT NOT NULL,
    login            TEXT NOT NULL,
    email            TEXT NOT NULL,
    imap_host        TEXT NOT NULL,
    imap_port        INTEGER NOT NULL,
    imap_tls         INTEGER NOT NULL,
    smtp_host        TEXT NOT NULL,
    smtp_port        INTEGER NOT NULL,
    smtp_tls         INTEGER NOT NULL,
    refresh_sealed   BLOB NOT NULL,
    created_at       INTEGER NOT NULL,
    PRIMARY KEY (issuer, subject),
    UNIQUE (user_hash, issuer)
);

CREATE INDEX IF NOT EXISTS oidc_links_provider_id ON oidc_links (provider_id);
