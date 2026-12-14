# Login fails after a password reset

In the installed Better Auth 1.7.5 code, a login warning of `User not found`
means either the email lookup failed or no matching password account was found.
It is logged before password verification. A wrong password on a valid account
instead logs `Invalid password`.

Receiving a reset email confirms that a user existed in the environment that
handled that request. It does not confirm that every running web instance uses
the same database, build and environment.

## Read the account status on the VPS

Copy `scripts/diagnose-auth.ts` to the deployed app's `scripts` directory. From
the app directory, using the same OS user and database environment as the web
process, run:

```bash
node --import tsx scripts/diagnose-auth.ts your-login-email@example.com
```

The command needs the project's dependencies, including `tsx`. It uses Next.js
production env-file precedence and keeps any variables already exported in the
shell. It performs a read-only transaction and reports counts, flags and dates;
it does not print password hashes, reset tokens or connection strings.

With PM2, check the working directory and script using `pm2 describe verifier-web`
(substitute your actual process name). A shell command does **not** inherit the
environment saved inside PM2. If PM2 uses an ecosystem file or exported variables,
ensure the diagnostic uses those same settings. Do not share raw `pm2 env`,
`pm2 jlist` or `.env` output, because they can contain credentials.

Interpret the output:

| Output | Meaning / next step |
| --- | --- |
| `matchingUsers: 0` | The address is absent from this database. Check the login address and deployed database configuration. |
| Multiple matches or `exact_email_match: false` | Stored email formatting is inconsistent. Inspect those records before correcting them. |
| `password_accounts: 0` | The user has no password account. Investigate why it is missing. |
| `password_accounts > 0`, `valid_password_accounts: 0` | Password rows exist, but their `account_id` does not match the owning user's `id`. |
| `valid_password_accounts > 1` | Duplicate password accounts need review. Do not delete a row without identifying the correct one. |
| `passwords_present: 0` | No correctly linked password account contains a password hash. |
| One valid account and one password | The basic data relationship is consistent. Compare the web process's environment and installed build with the diagnostic environment. |

`last_password_reset` is the latest reset activity recorded by this app for that
user. Its absence alone does not prove a reset failed: activity logging can fail.
`databaseTarget` is a fingerprint for comparing configured database endpoints;
different endpoints can still lead to the same database.

Do not recreate the user or overwrite the password as a first step. Identify the
data/configuration mismatch first so existing jobs and account ownership remain intact.

## Client-IP warning

The rate-limit warning about a shared bucket is a separate proxy configuration
issue. Better Auth needs a reliable client-IP header from a trusted proxy.
Configure it for the actual VPS proxy setup and ensure clients cannot bypass
that proxy to supply the trusted header themselves. Do not disable rate limiting
to address a password-account lookup failure.
