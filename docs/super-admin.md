# Protected Super Admin

The roles are `user`, `admin` and `super_admin`. All roles use the normal login
page, including Google login when enabled. Super Admins can access every existing
admin page, platform statistic, activity log, user account and verification result.

| Action | Admin | Super Admin |
| --- | --- | --- |
| View users, activity and platform analytics | Yes | Yes |
| Change a normal user's daily cap or suspension | Yes | Yes |
| Delete a normal user | Yes, with confirmation | Yes, with confirmation |
| Modify or delete another Admin | No | Yes |
| Modify or delete a Super Admin | No | Yes, if another active Super Admin remains |
| Grant or remove Admin / Super Admin roles | No | Yes |
| Cancel/recheck another Admin's or Super Admin's jobs | No | Yes |
| Change your own role, suspend yourself or delete yourself | No | No |

The final active, email-verified Super Admin cannot be deleted, downgraded,
suspended or marked unverified. PostgreSQL enforces this invariant after the first
owner is initialized, including simultaneous attempts against different owners.
Super Admins can maintain their own name/password through the normal account page.

Account mutations check the acting user's current database role inside the same
transaction as the change. The dashboard's hidden controls are an additional UI
cue. Better Auth's generic admin mutation, impersonation and session-list APIs are
disabled; account management goes through the application's protected actions.
Role and access changes revoke the affected account's sessions. Deletion removes
its accounts, sessions, jobs, results and usage; the acting admin's audit event is
retained. If checks are running, suspend the account and let them finish first.

## Promote your existing account during deployment

Use an existing account whose email you have confirmed. Do not create a second
account or change its password hash in PostgreSQL. `ADMIN_EMAILS` only grants the
regular Admin role at signup; it never grants Super Admin.

After pulling/transferring the updated frontend code, run these commands on the
VPS from the account that owns the PM2 website. Replace the dispatcher unit if
your actual name differs, and replace the email with **your verified account**:

```bash
cd /srv/http/verifier-app
sudo systemctl stop verifier-dispatcher
pm2 stop verifier-web
npm ci
DOTENV_PATH=/srv/http/verifier-app/.env npm run db:migrate
node --import tsx scripts/bootstrap-super-admin.ts your-email@example.com
npm run build
pm2 restart verifier-web --update-env
sudo systemctl start verifier-dispatcher
pm2 save
node --import tsx scripts/diagnose-deployment.ts
```

Run each command only when the preceding command succeeds. Use your real env-file
path if it is `.env.local`. The bootstrap command follows Next.js's production
environment precedence, so inherited variables and `.env.local` can override
`.env`; it must connect to the same database as the website.

Migration **`0005_super_admin_guard`** installs the database protection and revokes
existing admin/impersonation sessions. The bootstrap command explicitly promotes
the selected verified account, revokes its old sessions and records the change.
It refuses to promote a different account once a Super Admin is initialized;
additional promotions belong in **Admin -> Users**. Repeating it for an already
active Super Admin makes no changes.

An empty installation has no owner until this explicit initialization step. On a
fresh installation, first register and verify the intended owner's account, then
stop the web service and run the bootstrap command. Account-management actions are
blocked until the first Super Admin is initialized. Do not skip this step when
deploying to your existing VPS. The diagnostic should report:

```json
"superAdminGuard": { "initialized": true, "active_count": 1 }
```

`active_count` may be higher if you intentionally grant additional Super Admins.
Sign in again and open `/admin/users`; your account should show **Super Admin**.

## Check the protection

1. As Super Admin, grant Admin to a second test account.
2. Sign in as that Admin in another browser. Super Admin and Admin rows should
   show **Protected**, with no permission-changing controls. Normal users remain
   manageable.
3. Confirm a request attempting to change your role, daily cap, suspension or
   account is rejected by the server. Calling Better Auth's generic admin mutation
   endpoints should also fail.
4. Sign in as Super Admin again and verify you can manage the test Admin. Only
   promote another Super Admin deliberately; it receives the same owner powers.

Database owners and server operators still control the database and code. These
protections restrict application users; they cannot prevent someone with database
owner credentials from deliberately dropping triggers or altering the guard table.
Keep ordinary website Admins separate from VPS and PostgreSQL owner access.
