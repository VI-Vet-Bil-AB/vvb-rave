# Single sign-on (SSO)

Rave can use an OpenID Connect (OIDC) identity provider for single sign-on.
Administrators configure providers under **Administration → Single sign-on**,
and each user links their existing Rave account to a provider from an
authenticated session under **Settings → Security → Sign-in**. Sign-in never
creates a new Rave account: only an identity that is already linked to an
existing account can use it.

SSO sign-in and mailbox access work with the bundled Dovecot (the Docker stack,
the all-in-one image and the Debian/Proxmox LXC install). On a server whose
primary mailbox is an external IMAP server, users keep signing in with that
server's mailbox password; SSO is not offered on the sign-in page there.

## Prerequisites

Provider administration lives under Administration and needs the same setup as
the Users page: `USER_DIRECTORY_COMMAND` must be configured and the
administrator must be listed in `RAVE_ADMINS` (with two-step verification
according to `RAVE_ADMIN_REQUIRE_2FA`). A single administrator can also test
linking from Settings → Security → Sign-in.

## Supported providers

Any provider that supports OpenID Connect discovery works, including Google,
Microsoft Entra ID and self-hosted providers such as Keycloak or Authentik.

Rave reads the provider's configuration from
`<issuer>/.well-known/openid-configuration` and validates ID tokens through the
provider's JWKS. The authorization code flow uses PKCE (S256), a nonce and a
signed, expiring state value; the redirect URI must be registered exactly with
the provider.

Public provider issuers and endpoints must use HTTPS. A provider on a private
address or local host name (Keycloak, Authentik and similar on your own network)
must be listed in `OIDC_ALLOWED_PRIVATE_HOSTS`, in the same format as
`CALENDAR_ALLOWED_PRIVATE_HOSTS`: host names (optionally with a port) and
address ranges, separated by commas or spaces, for example
`keycloak.internal:8443, 192.168.1.0/24`. Listed hosts may also use plain HTTP.
Link-local and cloud metadata addresses stay refused even when listed; loopback
is allowed only through a listed loopback range or name. Without the setting,
only public hosts over HTTPS are accepted.

The redirect URI is not fetched by Rave, so it is not covered by
`OIDC_ALLOWED_PRIVATE_HOSTS`: it only needs to be an absolute `http` or `https`
URL with a host and path. A Rave reached at a LAN address or over plain HTTP can
therefore use its own callback URL without listing itself.

## Configure a provider

1. In your identity provider, create an application/client for Rave.
2. Add the callback URL Rave shows in the provider form:
   `https://<your host>/api/auth/oidc/<provider-id>/callback`.
3. In Rave, open **Administration → Single sign-on** and choose **Add
   provider**.
4. Enter:
   - **Provider ID**: lower-case letters, digits, `-` or `_` (for example
     `google` or `microsoft`). It is part of the callback URL and cannot be
     changed after the provider is created.
   - **Display name**: shown in Settings and on the sign-in page.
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
   - **Enabled**: whether the provider is offered for linking and sign-in.
5. **Save**. Rave checks the issuer URL, client ID, redirect URI and that
   `openid` is requested. The provider list shows the configured providers and
   lets an administrator edit or delete them. Changing a provider's issuer
   removes its account links and signs out its SSO sessions; deleting a
   provider removes its links and signs out its SSO sessions. Both revoke the
   links' stored refresh tokens when the provider has a revocation endpoint.

### Google

Use issuer `https://accounts.google.com`. In Google Cloud Console add
`https://<your host>/api/auth/oidc/google/callback` as an authorized redirect
URI for the OAuth client, then configure the client ID and secret under
Administration → Single sign-on.

### Microsoft Entra ID

Use issuer `https://login.microsoftonline.com/common/v2.0` (or a specific
tenant instead of `common`) and add
`https://<your host>/api/auth/oidc/microsoft/callback` as a web redirect URI in
the app registration. Request the scopes you need for the provider
(`openid`, `email`, `profile`). Entra ID ID tokens do not carry
`email_verified`; linking does not require that claim, since the link is keyed
on the issuer and subject rather than the email address.

### Other OpenID Connect providers

Configure the issuer URL, client ID/secret and redirect URI from the provider's
OIDC application settings. The issuer's discovery document must advertise
endpoints allowed by the endpoint policy above.

## Link your account

A user links a provider from **Settings → Security → Sign-in** while already
signed in with their existing method. Rave asks for re-authentication and a
CSRF-protected request before starting the provider flow, then verifies the
returned ID token (issuer, audience, expiry, nonce, signature and subject)
before storing the link. The callback also checks that the signed-in session
belongs to the user named in the sealed state. Linking does not require an
email address or an `email_verified` claim; the provider's email is stored
when present for display, and when the provider sends none only the provider
name is shown. A later sign-in flow that uses the email for mailbox access can
require verification.

- A provider identity (provider + issuer + subject) can be linked to only one
  Rave account, and a Rave account can have only one link per provider (even
  when a multi-tenant provider's token issuer varies).
- Linking never creates a new Rave account or changes the account's login.
- The provider's verified email is recorded with the link; an ID token or
  userinfo response that does not explicitly say `email_verified: true` is
  refused.
- **Disconnect** removes the link, signs out sessions created with that
  provider, and revokes the stored refresh token with the provider when it has
  a revocation endpoint.

## Sign in

Every enabled provider appears on the sign-in page as **Continue with
<display name>**. Starting it redirects the browser to the provider; the
callback accepts the identity only when:

- the provider is enabled and the returned ID token passes the same checks as
  linking (issuer, audience, expiry, nonce, signature and a verified email);
- the provider subject is linked to an existing Rave account;
- the link's account is still active: not disabled or being deleted in Rave's
  database, and present and enabled in the user directory when one is
  configured;
- the server has the bundled-Dovecot mailbox path configured.

Sign-in never creates a Rave account or a link. An SSO-linked user does not get
an additional Rave TOTP/passkey prompt. An administrator signed in through SSO
satisfies Rave's administrator two-step requirement through the configured
identity provider; no local factor or local re-authentication step-up is
required.

Every OIDC session starts Rave's ten-minute recent-authentication timer. When
it expires, Settings offers **Confirm with single sign-on**; the provider flow
confirms the same session and refreshes the timer without replacing the mailbox
session. Password changes and local TOTP/passkey enrollment or removal are not
available from an OIDC session, because those flows need the mailbox password:
manage local sign-in methods after signing in with the password, and manage the
SSO factors at the identity provider.

The provider's refresh token is refreshed and rotated on sign-in when the
provider issues a new one; the encrypted link record on the server is updated
under the link's serialisation lock.

## Mailbox access (bundled Dovecot)

The primary mailbox on the bundled Dovecot uses IMAP, SMTP and ManageSieve
XOAUTH2. Rave does not forward the identity provider's access token to
Dovecot. For a new IMAP, SMTP or ManageSieve connection of an SSO session,
Rave:

1. checks that the sealed session marker is genuine, that the requesting
   mailbox login matches the link, and that the link and account are still
   active;
2. uses the link's cached provider access token until shortly before it
   expires, refreshing with the encrypted refresh token and storing a rotated
   refresh token under the link's lock when needed (the same lock and a
   compare-and-swap update prevent concurrent sign-ins and connections from
   overwriting each other's rotation);
3. mints a short-lived signed mailbox token (five minutes) for that login.

Dovecot's OAuth2 passdb sends that mailbox token to Rave's internal
introspection listener (`POST /internal/sso/introspect`), which verifies the
signature and expiry, the link, the enabled provider and the active account,
then answers with the mailbox login. Dovecot's `auth_cache_size` remains 0, so
a disabled account is rejected on the next connection or introspection.

The introspection listener is not on the public API router. In the Docker stack
it listens on Rave's port 3002 on the internal Docker network only (not
published); in the all-in-one image and the LXC install it listens on
`127.0.0.1:3002` only. Dovecot authenticates with a dedicated shared secret
generated on the `dovecot-auth` volume (`/etc/dovecot/auth/sso-introspect.key`),
not with a provider client secret. The listener accepts small form posts only
and is rate-limited per source address.

- Unlinking a provider signs out its SSO sessions and stops new mailbox
  connections at once. Disabling an account in Rave stops new connections and
  sessions immediately.
- An already-open IMAP connection (for example an IDLE connection) stays
  usable until it disconnects; the next connection has to pass the checks
  above, so disabling the account at the identity provider takes effect when
  the provider refresh fails.
- Provider access tokens never reach Dovecot. External IMAP clients (native
  mail apps) keep using their mailbox password or app password; they do not
  log in with SSO.
- ManageSieve uses the same XOAUTH2 mailbox token, so filters can be pushed
  and the server-side Sieve script can be read and edited in an SSO session.
  Updating filters replaces any previously pushed `rav-filters` script instead
  of leaving a stale script to filter mail a second time alongside Rave's own
  rules.
- On a server whose primary mailbox is an external IMAP server (not the
  bundled Dovecot), users keep that server's own mailbox credentials for
  sign-in; linking is not used to sign in there.

## Security notes

- Provider client secrets and refresh tokens are stored encrypted with
  AES-256-GCM using the server key `data_dir/oidc_signin.key`. The key never
  leaves the server's data directory. An SSO session stores only an AEAD-sealed
  identity marker, bound to its mailbox login on use; a user-chosen password
  that happens to start with the marker prefix is never treated as SSO. The
  mailbox-token signing key is `data_dir/oidc_mailbox.key`. Provider access
  tokens are cached in memory only, per link, until near expiry.
- The OIDC state is sealed and expiring; the nonce and PKCE verifier are kept
  in an HttpOnly cookie path-scoped to the auth API under the configured base
  path (`/api/auth`, or e.g. `/webmail/api/auth` with `BASE_PATH=/webmail`).
- Only providers enabled by an administrator are offered to users.
- The internal introspection listener reads its shared secret file on every
  request and compares the Basic auth password in constant time. Its response
  carries only `active` and the mailbox `username` (never tokens or secrets).
