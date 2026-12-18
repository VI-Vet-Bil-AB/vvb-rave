# Single sign-on (SSO)

Rave can use an OpenID Connect (OIDC) identity provider for single sign-on.
Administrators configure providers under **Administration → Single sign-on**,
and each user links their existing Rave account to a provider from an
authenticated session under **Settings → Security → Sign-in**. Sign-in never
creates a new Rave account: only an identity that is already linked to an
existing account can use it.

This first part of SSO covers provider configuration and account linking.
The login-page sign-in flow and mailbox access through the bundled Dovecot
(XOAUTH2) are added separately; until that lands, linking prepares an account
for SSO but does not add a button to the sign-in page or change how anyone
signs in today. Refresh tokens are not requested or stored yet.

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
   - **Display name**: shown in Settings and in the administrator's log.
   - **Issuer URL**: the provider's OpenID Connect issuer, for example
     `https://accounts.google.com` or
     `https://login.microsoftonline.com/common/v2.0`.
   - **Client ID** and **Client secret**: from the provider application. The
     secret is optional for public clients and is stored encrypted on the
     server.
   - **Redirect URI**: the callback URL registered with the provider.
   - **Scopes**: space-separated, must include `openid`. Include `email` and
     `profile` for identity details. `offline_access` is not requested yet and
     is left out even if configured.
   - **Enabled**: whether the provider is offered to users for linking.
5. **Save**. Rave checks the issuer URL, client ID, the redirect URI's shape
   and that `openid` is requested. Provider changes are recorded in the administrators'
   log. The provider list lets an administrator edit or delete providers.
   Changing a provider's issuer removes its account links; deleting a provider
   removes its links too.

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
- Linking prepares the account for SSO sign-in, which is not available yet: it
  does not change how the user signs in today, does not bypass password or
  second-factor sign-in, and does not grant mailbox access.
- **Disconnect** removes the link.

## Security notes

- Provider client secrets are stored encrypted with AES-256-GCM using the
  server key `data_dir/oidc_signin.key`. The key never leaves the server's data
  directory. Refresh tokens are not requested or stored in this part.
- The OIDC state is sealed and expiring; the nonce and PKCE verifier are kept
  in an HttpOnly `__Host-rav_oidc_signin` cookie (Path `/`, Secure) in HTTPS
  deployments (plain HTTP development uses an unprefixed cookie because
  browsers reject `__Host-` without Secure). The state names the signed-in
  account, and the callback verifies the live session before writing a link.
- When SSO sign-in is added, the identity provider will be the identity and MFA
  authority for that sign-in path; an SSO-linked user will not use Rave's
  password or local second factor there.
- Only providers enabled by an administrator are offered to users.
- SSO sign-in is for Rave itself. Users whose primary mailbox is an external
  IMAP server keep that server's own credentials; the bundled Dovecot XOAUTH2
  path is handled by the mailbox/Dovecot SSO change.
