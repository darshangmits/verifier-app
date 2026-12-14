# Enable Google sign-in

The login and signup pages offer **Continue with Google** when both Google
credentials are configured on the server. Better Auth handles the redirect,
authorization-code exchange, account linking and session cookies using the
existing auth tables. This feature requires no new package or database migration.

The subsequent [Super Admin update](super-admin.md) does require migration `0005`
and owner initialization. Google login preserves that account's `super_admin` role;
it does not grant this role based on an email address or a browser-submitted field.

## 1. Create the Google OAuth client

In [Google Cloud Console](https://console.cloud.google.com/), select or create a
project, then open **Google Auth Platform**:

1. **Branding:** set the app name (`Email Verifier`), user support email and
   developer contact email. Configure the application homepage and a real privacy
   policy URL for your service. Use your authorized domain `iqonicdesign.net`; complete
   any domain/branding verification Google requests for your project.
2. **Audience:** choose **External** if ordinary Gmail users and customers outside
   your Workspace organization should log in. During testing, add your test Google
   accounts. For public release, switch to **In production / Publish app** and
   complete any requirements displayed by Google.
3. **Data Access:** use only the identity scopes `openid`, `email`, and `profile`.
4. **Clients -> Create client:** choose **Web application**. Older Console navigation
   calls this **APIs & Services -> Credentials -> Create OAuth client ID**.

Configure the client with these values:

| Setting | Production value |
| --- | --- |
| Authorized redirect URI | `https://verifier-app.iqonicdesign.net/api/auth/callback/google` |
| Authorized JavaScript origin, if configuring this field | `https://verifier-app.iqonicdesign.net` |

The redirect URI must match exactly, including HTTPS and the path, with no trailing
slash. This implementation uses the server redirect flow; it does not use One Tap
or the Google browser SDK. No Gmail API permissions are requested.

For local testing, use a development Web client with redirect URI
`http://localhost:3000/api/auth/callback/google` and
`BETTER_AUTH_URL=http://localhost:3000`.

Sources: [Google web-server OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server),
[Google branding and consent settings](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid),
and [Better Auth's Google provider](https://better-auth.com/docs/authentication/google).

## 2. Configure the VPS website

Copy the client ID and client secret from Google into the website's existing
environment file in `/srv/http/verifier-app` (`.env` on your deployment):

```dotenv
BETTER_AUTH_URL=https://verifier-app.iqonicdesign.net
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
```

Keep the existing `BETTER_AUTH_SECRET` unchanged. Both Google values must be
present; otherwise the Google buttons are hidden and the provider is disabled.
The client secret belongs only in the server environment, never in
`NEXT_PUBLIC_*`, source control or a browser bundle.

The existing Apache proxy forwards `/api/auth/callback/google` to Next.js. Keep
Cloudflare from caching or challenging auth callback routes in a way that blocks
the OAuth return. The dispatcher and Reacher do not need Google credentials.

## 3. Deploy

Transfer/pull the updated frontend code first. Use the account that owns the
existing PM2 process:

```bash
cd /srv/http/verifier-app
pm2 stop verifier-web
npm ci
npm run build
pm2 restart verifier-web --update-env
```

Run each command only after the previous one succeeds. If PM2's ecosystem file
already defines either Google value or `BETTER_AUTH_URL`, update it there as well:
inherited process variables override `.env` values. Keep the web process's existing
loopback binding and working directory.

This update only needs a web rebuild/restart. If you have not deployed the earlier
queue fixes, also follow [the Apache VPS runbook](deploy-apache-cloudflare.md) for
migration `0004` and the dispatcher restart.

## 4. Confirm the behavior

- Open `/login` and `/signup`: both should offer **Continue with Google**.
- Use a new Google test account: it should reach `/dashboard`, create a normal
  user and receive `DEFAULT_DAILY_CAP` (2,000 unless changed).
- Use the Google account for an existing, email-verified user: the same user ID,
  results, role, password and custom daily cap are retained. Google becomes an
  additional login method. The original password should still work.
- A matching local account that has not verified its email must first use its
  password login and confirm its email; Google will not attach silently to that
  unverified account. The existing Forgot password flow can recover its password.
- Cancel Google's consent screen: the app should show a readable error and allow
  another attempt. A suspended user must remain blocked.
- Use the Google account of a user who has turned on two-factor authentication:
  after Google, the login page should ask for the authenticator (or backup) code,
  and only a correct code opens the dashboard.

Google users whose provider email is verified do not need another confirmation
email from this app. If Google does not return a verified email, the app requires
email confirmation before creating a session. A user created only through Google
has no app password initially; Forgot password can set one if needed.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Google button missing | Both server env values are set; the updated web build is running; restart PM2 after env changes. |
| `redirect_uri_mismatch` | The Web client's redirect URI exactly matches `https://verifier-app.iqonicdesign.net/api/auth/callback/google`; check `BETTER_AUTH_URL`. |
| `invalid_client` | Client ID and secret belong to the same Google Web application client; remove accidental whitespace or stale PM2 overrides. |
| Access blocked / test users only | Check Audience, test accounts, publishing status and any Google Workspace admin restrictions. |
| Account already uses this email | Confirm the existing local account's email with password login before retrying Google. |
| Google login skips the 2FA code | The web build includes the Google 2FA fix in `src/lib/auth.ts`; rebuild and restart PM2. |
| Request expired / state error | Start again from `/login` in the same browser; verify HTTPS, cookie handling and that Cloudflare does not cache `/api/auth/*`. |

Automated tests exercise the installed Better Auth provider and callback with
mocked Google token/JWKS responses, including signed test tokens, matching users,
verification, bans, state handling, redirects and the two-factor code step. Real Google credentials and
browser consent still need a final check on the live website after configuration.
