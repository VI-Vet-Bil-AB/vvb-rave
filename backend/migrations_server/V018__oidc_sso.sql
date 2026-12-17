-- Generic OIDC SSO: provider configurations managed in the web UI and links
-- from an OIDC subject to an existing Rave account. The previous Google-only
-- link table already stores issuer and subject, so its rows continue to work.
ALTER TABLE google_signin_links RENAME TO oidc_links;
ALTER TABLE oidc_links RENAME COLUMN google_email TO email;
ALTER TABLE oidc_links ADD COLUMN provider_id TEXT NOT NULL DEFAULT '';
UPDATE oidc_links SET provider_id = 'google' WHERE issuer = 'https://accounts.google.com';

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
