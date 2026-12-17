-- "Continue with Google": a Google subject linked to one existing Rave
-- account, plus the sealed Google refresh token used as the primary mailbox
-- credential through IMAP/SMTP XOAUTH2. Linking happens only from an
-- authenticated session; a login never creates a row here.
CREATE TABLE IF NOT EXISTS google_signin_links (
    issuer           TEXT NOT NULL,
    subject          TEXT NOT NULL,
    user_hash        TEXT NOT NULL,
    login            TEXT NOT NULL,
    google_email     TEXT NOT NULL,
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
