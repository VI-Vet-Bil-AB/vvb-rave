-- Pin each invitation to the provider the administrator chose, and note
-- whether creating the invitation added the directory user (so revoking the
-- invitation can offer to remove that still-unaccepted account).
ALTER TABLE sso_invitations ADD COLUMN provider_id TEXT NOT NULL DEFAULT '';
ALTER TABLE sso_invitations ADD COLUMN created_user INTEGER NOT NULL DEFAULT 0;
