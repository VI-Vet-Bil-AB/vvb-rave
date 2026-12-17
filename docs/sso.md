# Single sign-on (SSO)

Rave can use an OpenID Connect (OIDC) identity provider for single sign-on.
Administrators configure providers under Settings → Security, and each user
links their existing Rave account to a provider from an authenticated session.
Sign-in never creates a new Rave account: only an identity that is already
linked to an existing account can use it.

This first part of SSO covers provider configuration and account linking. The
login-page sign-in flow and mailbox access through the bundled Dovecot (XOAUTH2)
are added separately; until that lands, enabling a provider does not add a
button to the sign-in page.

## Supported providers

Any provider that supports OpenID Connect discovery works, including Google,
Microsoft Entra ID and self-hosted providers such as Keycloak or Authentik.

Rave reads the provider's configuration from
`<issuer>/.well-known/openid-configuration` and validates ID tokens through the
provider's JWKS. The authorization code flow uses PKCE (S256), a nonce and a
signed, expiring state value; the redirect URI must be registered exactly with
the provider.

## Configure a provider

1. In your identity provider, create an application/client for Rave.
2. Add the callback URL Rave shows in the provider form:
   `https://<your host>/api/auth/oidc/<provider-id>/callback`.
3. In Rave, open **Settings → Security → SSO administration** and choose **Add
   provider**.
4. Enter:
   - **Provider ID**: lower-case letters, digits, `-` or `_` (for example
     `google` or `microsoft`). It is part of the callback URL and cannot be
     changed after the provider is created.
   - **Display name**: shown in Settings and, when sign-in is available, on the
     login page.
   - **Issuer URL**: the provider's OpenID Connect issuer, for example
     `https://accounts.google.com` or
     `https://login.microsoftonline.com/common/v2.0`.
   - **Client ID** and **Client secret**: from the provider application. The
     secret is optional for public clients and is stored encrypted on the
     server.
   - **Redirect URI**: the callback URL registered with the provider.
   - **Scopes**: space-separated, must include `openid`. Include `email` and
     `profile` for identity details; include `offline_access` if the provider
     needs it for refresh tokens (Google uses `access_type=offline` instead).
   - **Enabled**: whether the provider is offered to users for linking.
5. **Save**. Rave checks the issuer URL, client ID, redirect URI and that
   `openid` is requested. The provider list shows the configured providers and
   lets an administrator edit or delete them. Changing a provider's issuer
   removes its account links; deleting a provider removes its links. Both
   revoke the links' stored refresh tokens when the provider has a revocation
   endpoint.

### Google

Use issuer `https://accounts.google.com`. In Google Cloud Console add
`https://<your host>/api/auth/oidc/google/callback` as an authorized redirect
URI for the OAuth client, then configure the client ID and secret under
Settings → Security.

### Microsoft Entra ID

Use issuer `https://login.microsoftonline.com/common/v2.0` (or a specific
tenant instead of `common`) and add
`https://<your host>/api/auth/oidc/microsoft/callback` as a web redirect URI in
the app registration. Request the scopes you need for the provider
(`openid`, `email`, `profile`, `offline_access`).

### Other OpenID Connect providers

Configure the issuer URL, client ID/secret and redirect URI from the provider's
OIDC application settings. The issuer's discovery document must advertise
HTTPS endpoints (plain HTTP is accepted only for `127.0.0.1` during
development).

## Link your account

A user links a provider from **Settings → Security → Sign-in** while already
signed in with their existing method. Rave asks for re-authentication and a
CSRF-protected request before starting the provider flow, then verifies the
returned ID token (issuer, audience, expiry, nonce, signature and email) before
storing the link.

- A provider identity (issuer + subject) can be linked to only one Rave account,
  and a Rave account can have one link per provider issuer.
- Linking never creates a new Rave account or changes the account's login.
- The provider's verified email is recorded with the link; an ID token or
  userinfo response that does not explicitly say `email_verified: true` is
  refused.
- **Disconnect** removes the link and revokes the stored refresh token with the
  provider when it has a revocation endpoint.

## Security notes

- Provider client secrets and refresh tokens are stored encrypted with
  AES-256-GCM using the server key `data_dir/oidc_signin.key`. The key never
  leaves the server's data directory.
- The OIDC state is sealed and expiring; the nonce and PKCE verifier are kept
  in an HttpOnly cookie path-scoped to the auth API under the configured base
  path (`/api/auth`, or e.g. `/webmail/api/auth` with `BASE_PATH=/webmail`).
- When SSO sign-in is enabled, the identity provider is the identity and MFA
  authority for that sign-in path; an SSO-linked user does not use Rave's
  password or local second factor there.
- Only providers enabled by an administrator are offered to users.
- SSO sign-in is for Rave itself. Users whose primary mailbox is an external
  IMAP server keep that server's own credentials; the bundled Dovecot XOAUTH2
  path is handled by the mailbox/Dovecot SSO change.
