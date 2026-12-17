-- SSO-only sign-in and email invitations to link an SSO account.
--
-- `last_login_at` on a link proves that the linked identity has actually
-- completed an OIDC sign-in. Linking alone does not set it, so an
-- administrator cannot enable SSO-only before a successful SSO login.
ALTER TABLE oidc_links ADD COLUMN last_login_at INTEGER;

-- Server-wide authentication policy (one row, id = 1). The stored setting
-- can be bypassed at startup with DISABLE_SSO_ONLY, which never changes this
-- row (see routes/sso_admin.rs).
CREATE TABLE auth_settings (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    sso_only   INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT
);

INSERT OR IGNORE INTO auth_settings (id, sso_only, updated_at, updated_by) VALUES (1, 0, 0, NULL);

-- One-time invitation links to onboard a user onto SSO. Only the SHA-256 of
-- the token is kept; the raw token exists only in the email link.
CREATE TABLE sso_invitations (
    id                   TEXT PRIMARY KEY,
    token_sha256         TEXT NOT NULL UNIQUE,
    login                TEXT NOT NULL,
    created_by           TEXT NOT NULL,
    created_at           INTEGER NOT NULL,
    expires_at           INTEGER NOT NULL,
    last_sent_at         INTEGER,
    accepted_at          INTEGER,
    accepted_provider_id TEXT,
    accepted_subject     TEXT,
    revoked_at           INTEGER
);

CREATE INDEX sso_invitations_login ON sso_invitations (login);
