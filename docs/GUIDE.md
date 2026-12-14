# Email Verifier: complete guide

One place to start, whoever you are:

| You want to… | Read |
| --- | --- |
| **Use the website** to check email addresses | [Part 1: Using Email Verifier](#part-1-using-email-verifier) |
| **Install and run** your own copy on a server | [Part 2: Installing and deploying](#part-2-installing-and-deploying) |
| **Change the code** or contribute | [Part 3: Developer guide](#part-3-developer-guide) |
| Fix something that's broken | [Part 4: Troubleshooting](#part-4-troubleshooting) |

---

## What it is

Email Verifier is a free, multi-user website that tells you whether email
addresses really exist, **without sending any email**. People sign up, check one
address or upload a whole list, and download the results. Admins manage users and
daily limits.

It is made of two repositories:

| Repository | What it contains |
| --- | --- |
| [`verifier-app`](https://github.com/code-withdarshan/verifier-app) (this one) | The website, the admin area, and the **dispatcher** (the queue worker) |
| [`check-if-email-exists`](https://github.com/code-withdarshan/check-if-email-exists) | The **engine** (Reacher, written in Rust) that talks to mail servers |

```text
Visitor ─► Website (Next.js) ─► PostgreSQL ◄─ Dispatcher ─► Engine ─► port 25 ─► recipient's mail server
              accounts, lists,        queue, results    fair queue,     asks "does this
              results pages                             daily caps      mailbox exist?"
```

- The **website never talks to the engine.** It writes checks into the database
  and reads results back.
- The **dispatcher** takes waiting checks from the database, fairly between users,
  sends them to the engine at a safe pace, and saves the answers.
- The **engine** connects to the recipient's mail server on port 25, asks whether
  the mailbox exists, and hangs up before any message is sent.

If the dispatcher or engine is down, people can still log in and queue checks;
they run when it comes back.

---

## Part 1: Using Email Verifier

### Create an account

1. Open the site and choose **Sign up** (or **Continue with Google** if it's shown).
2. Click the link in the confirmation email. Check spam if it doesn't arrive.
3. You land on the **Dashboard**. The top bar shows **Checker online** when
   verification is running. If it shows **Checker offline**, you can still queue
   checks; they run when it's back.

Forgot your password? Use **Forgot password** on the login page.

### Two-factor authentication

Open **Account** and choose **Set up two-factor authentication**. Confirm your
password, scan the QR code with an authenticator app, enter the 6-digit code and
save the backup codes. After that, every login asks for a code from the app,
whether you log in with your password or with **Continue with Google**. If you
lose your phone, use **Lost your phone? Use a backup code**. Each backup code works
once.

Setting up 2FA asks for your password. If you only ever logged in with Google, use
**Forgot password** to set one first.

### Check one address

**Dashboard → Single check**, type the address and press **Check**. Most answers
take a few seconds. Some mail servers say "try again later"; the check then stays
queued and is retried automatically after 10 and then 30 minutes. The answer
appears under **Recent checks**.

### Check a list

**Dashboard → Bulk check**, then either:

- **Upload a CSV or Excel (.xlsx) file** (the email column is found automatically;
  other columns are kept; in a workbook, the first sheet with emails is used),
- **Paste addresses**, one per line,
- **Paste a Google Sheet link** (public sheets, import only), or
- **Choose from Google Drive** to have results written back into your sheet
  (if the site owner has enabled it, see [Google Sheets](google-sheets.md)).

Before you start, you see how many addresses are unique, duplicated or skipped.
These free prechecks run first and **don't use any of your daily checks**:

| Precheck | Default |
| --- | --- |
| Bad format | Always skipped |
| Likely typo in the domain (e.g. `gmial.com`) | Skipped with a suggested fix, but only when the domain can't receive email. Real domains one letter away (`aon.com`, `yahoo.co.id`) are checked. |
| Temporary / disposable address | Skipped |
| Shared role address (`info@`, `support@`…) | Checked (you can choose to skip) |

Duplicates stay in your results but are checked only once.

Checks are spaced out to protect results (about 10 a minute at most), so the
form shows the least time the list will take. Tick **Email me when it's done**
to get a summary with a link when it finishes (not sent for lists that finish
within two minutes). On the results page, the browser tab shows the progress,
the status line gives the time left based on the list's real speed, and
**Alert me when done** shows a browser alert if the tab is still open.

While a list is running you can **Pause**, **Resume** or **Stop** it. Stop is
permanent but keeps every result so far. Details:
[Bulk verification controls](bulk-verification.md).

When it's done, **Download** the results as a CSV. All your lists stay under
**History**.

### What the results mean

| Result | Meaning | What to do |
| --- | --- | --- |
| **Safe** | The mail server accepted this mailbox. | Fine to send. Delivery is still not 100% guaranteed. |
| **Risky** | It may work, but it's a catch-all domain, a disposable or role address, or the inbox is full. | Send with care, or leave it out of important campaigns. |
| **Invalid** | The address doesn't exist or can't receive email. | Remove it. |
| **Unknown** | The mail server didn't give a clear answer. | Recheck later. Large providers sometimes refuse to answer. |
| **Failed** | The check couldn't finish after several tries. | Not charged; recheck later. |

Each row has a **Next step** (Send, Send with care, Fix typo, Re-check later or
Remove; hover it for why), a plain-English **reason** and the mail server's
**reply**. The CSV download has the next step too, in the `next_step` column.
**Show raw data** shows everything the engine returned.

When a list has finished, **Re-check** queues addresses again: the unknown ones,
or the risky, invalid, failed or safe ones, or everything. Each re-checked address
uses a daily check again. Re-checking safe addresses is useful before sending to an
older list, since mailboxes get closed over time.

### Report bounces

After sending, paste the addresses that bounced (or arrived) on **Report bounces**
and press **These bounced** or **These were delivered**. Each report is compared
with the result the address got when you last checked it, and the page shows how
often each result was right. Reports cost no checks.

### Daily limit

Each account can run a fixed number of checks per day (2,000 by default). The day
resets at midnight in the site's time zone. Skipped and duplicate addresses don't
count; checks that fail for technical reasons are refunded. Your usage is shown on
the Dashboard. Ask an admin if you need more.

### For admins

The **Admin** section in the sidebar has:

- **Platform:** totals, usage charts and checker status, plus:
  - **Sending setup:** the engine's hourly self-check of the server's reverse DNS,
    HELO name, Spamhaus/SpamCop listings, sender address and outgoing port 25.
  - **Why results are unknown:** the last 7 days' unknown results by cause, with
    the domains each cause hit most.
  - **Accuracy from bounce reports:** what users reported after sending, by the
    result each address got.
- **Users:** change a user's daily limit, suspend or delete an account.
- **Activity log:** sign-ups, logins, lists and admin actions.

There are three roles: `user`, `admin` and `super_admin`. Only a Super Admin can
grant or remove admin rights. See [Protected Super Admin](super-admin.md).

---

## Part 2: Installing and deploying

### Choose a setup

| Setup | Good for | Guide |
| --- | --- | --- |
| **One Ubuntu VPS, no Docker** (recommended) | Production. Everything on one server with systemd and Nginx. | [deploy-vps.md](deploy-vps.md) |
| **VPS with Apache, PM2 and Cloudflare** | Updating the existing `verifier-app.iqonicdesign.net` server | [deploy-apache-cloudflare.md](deploy-apache-cloudflare.md) |
| **Vercel + Neon + your own PC** | Free hosting. The website is in the cloud and checks run from a home PC with Docker. | [deploy-vercel-neon.md](deploy-vercel-neon.md) |

Optional add-ons, after the site works:
[Google sign-in](google-sign-in.md) · [Google Sheets](google-sheets.md).

### Before you start (all setups)

These decide whether the service works at all. Don't skip them.

1. **Outgoing port 25 must be open.** Test from the machine that will run the
   engine: `nc -vz -w 5 gmail-smtp-in.l.google.com 25`. Most cloud hosts block it
   by default; ask support to unblock it "for email verification, no bulk sending".
   Free cloud platforms (Vercel, most PaaS) can't run the engine for this reason.
2. **Reverse DNS (PTR)** for the server's IPv4 *and* IPv6 must point to a real name,
   e.g. `verify.example.com`, and that name goes in `RCH__HELLO_NAME`. Without it,
   Gmail, Outlook and Yahoo answer "unknown".
3. **A real sender mailbox** you own (e.g. `check@yourcompany.com`) for
   `RCH__FROM_EMAIL`. No mail is sent from it, but some servers check that it exists.
4. **Server size:** at least 2 GB RAM plus swap. Compiling the engine needs memory.
5. **A Gmail App Password** (or other SMTP account) for sign-up and reset emails.

### The parts you install

| Part | Runs as | Listens on | Settings |
| --- | --- | --- | --- |
| PostgreSQL | system service | `127.0.0.1:5432` | database user and password |
| Engine (`reacher_backend`) | `verifier-engine` service | `127.0.0.1:8080` | `/etc/verifier-engine.env` |
| Website (`next start`) | `verifier-web` service (or PM2) | `127.0.0.1:3000` | `.env.local` (or `.env`) |
| Dispatcher (`dispatcher/index.ts`) | `verifier-dispatcher` service | `127.0.0.1:8787` (wake call) | same file as the website |
| Nginx or Apache | system service | `80`, `443` (public) | site config + HTTPS certificate |

Only ports 22, 80 and 443 should be reachable from the internet.

### Install in short

The full step-by-step with explanations is [deploy-vps.md](deploy-vps.md). The order is:

1. Prepare the server: packages, swap, firewall, a `verifier` service account.
2. Generate secrets:
   ```bash
   echo "ENGINE_SECRET=$(openssl rand -hex 32)"
   echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)"
   echo "DISPATCHER_TOKEN=$(openssl rand -hex 24)"
   echo "DB_PASSWORD=$(openssl rand -hex 16)"
   ```
3. Create the PostgreSQL user and database.
4. Build and start the engine:
   ```bash
   git clone https://github.com/code-withdarshan/check-if-email-exists.git engine
   cd engine && SQLX_OFFLINE=true cargo build --release --bin reacher_backend
   ```
   Run it with `RCH__WORKER__ENABLE=false`; the dispatcher does the queueing.
5. Install the website and dispatcher:
   ```bash
   git clone https://github.com/code-withdarshan/verifier-app.git app
   cd app && cp .env.example .env.local   # fill it in, see the table below
   npm ci
   npm run db:migrate
   npm run build
   ```
6. Create the `verifier-web` and `verifier-dispatcher` services.
7. Put Nginx (or Apache) with HTTPS in front of port 3000.
8. Sign up with your own account, confirm it, then make yourself the owner:
   ```bash
   node --import tsx scripts/bootstrap-super-admin.ts you@example.com
   ```
9. Check it works: the top bar says **Checker online**, and a single check of
   `someone-made-up-12345@gmail.com` returns **Invalid**.
10. Set up nightly database backups (step 8 of [deploy-vps.md](deploy-vps.md)).

### Settings reference

Website and dispatcher (`.env.local`, template in [`.env.example`](../.env.example)):

| Setting | Required | What |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string. On Neon, the dispatcher and migrations need the **direct** (non-pooled) one. |
| `BETTER_AUTH_SECRET` | yes | Signs login sessions and encrypts Google tokens. Changing it logs everyone out. |
| `BETTER_AUTH_URL` | yes | The exact public address, e.g. `https://verify.example.com` (no trailing slash). |
| `AUTH_IP_HEADER` | yes behind a proxy | `x-real-ip` for Nginx/Apache. Vercel is detected automatically. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | for emails | Sign-up, reset and "list finished" emails (the dispatcher sends the last ones, so it needs these and `BETTER_AUTH_URL` too). Without `SMTP_PASS`, emails are printed in the log (dev only). |
| `ADMIN_EMAILS` | no | These addresses become regular Admins when they sign up. |
| `DEFAULT_DAILY_CAP` | no | Checks per user per day for new accounts (default 2000). |
| `APP_TIMEZONE` | yes | When the "day" starts, e.g. `Asia/Kolkata`. Must be the same everywhere; don't change it later. |
| `MAX_PENDING_PER_USER`, `MAX_PENDING_GLOBAL` | no | Most queued + running checks per user and overall. |
| `DISPATCHER_TOKEN` | yes | Shared by the website and dispatcher for the wake call. |
| `DISPATCHER_WAKE_URL` | same server | `http://127.0.0.1:8787` so the website starts new work immediately. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | Google sign-in ([guide](google-sign-in.md)). |
| `GOOGLE_PICKER_API_KEY`, `GOOGLE_PROJECT_NUMBER` | no | Google Sheets write-back ([guide](google-sheets.md)). |

Dispatcher only:

| Setting | Default | What |
| --- | --- | --- |
| `ENGINE_URL` | `http://127.0.0.1:8080` | Where the engine listens. |
| `ENGINE_SECRET` | | Must equal the engine's `RCH__HEADER_SECRET`. |
| `DISPATCHER_CONCURRENCY` | `3` | Checks running at the same time. |
| `DISPATCHER_MIN_GAP_MS` | `6000` | Minimum time between starting two checks (protects the IP). |
| `DISPATCHER_IDLE_POLL_MS` | `3000` | How often to look for work when idle. Use a large value on Neon. |
| `DISPATCHER_HEARTBEAT_MS` | `60000` | How often it reports "Checker online". |
| `DISPATCHER_WAKE_PORT` | `8787` | Port for the website's wake call. |
| `DOTENV_PATH` | `.env.local` | Settings file the dispatcher and migrations read. |

Engine (`/etc/verifier-engine.env`):

| Setting | Example | What |
| --- | --- | --- |
| `RCH__HTTP_HOST`, `RCH__HTTP_PORT` | `127.0.0.1`, `8080` | Keep it private. |
| `RCH__HEADER_SECRET` | | The `ENGINE_SECRET` above. |
| `RCH__HELLO_NAME` | `verify.example.com` | Must match the reverse DNS. |
| `RCH__FROM_EMAIL` | `check@yourcompany.com` | A real mailbox you own. |
| `RCH__THROTTLE__MAX_REQUESTS_PER_MINUTE` / `_PER_DAY` | `10` / `5000` | Limits for the whole server. Raise slowly. |
| `RCH__WORKER__ENABLE` | `false` | Leave off; the dispatcher replaces the engine's worker mode. |

### Updating to a new version

Website and dispatcher. **Always migrate before starting the new code**:

```bash
cd /opt/verifier/app                     # or /srv/http/verifier-app
sudo systemctl stop verifier-dispatcher
git pull
npm ci
npm run db:migrate                       # add DOTENV_PATH=… if your file is .env
npm run build
sudo systemctl restart verifier-web      # or: pm2 restart verifier-web --update-env
sudo systemctl start verifier-dispatcher
node --import tsx scripts/diagnose-deployment.ts
```

Engine:

```bash
cd /opt/verifier/engine
git pull
SQLX_OFFLINE=true cargo build --release --bin reacher_backend
sudo systemctl restart verifier-engine
```

The diagnostic prints the build, the applied migrations, queue counts and the last
dispatcher heartbeat, without any secrets. Release-specific steps are in
[deploy-apache-cloudflare.md](deploy-apache-cloudflare.md).

### Keeping it healthy

- **IP reputation is everything.** Keep throttle limits modest and never send bulk
  email from this server. The Platform page's **Sending setup** card shows the
  engine's hourly check of reverse DNS, blocklists and port 25; if "unknown" results
  suddenly increase, look there and at **Why results are unknown** first.
- **Back up the database** every night and copy backups off the server.
- **Keep secrets private:** the env files are `chmod 600` and never committed.
- **License:** the engine is AGPL. If others use your service, publish your
  modified engine source (a public GitHub repository is enough).

| Task | Command |
| --- | --- |
| Is everything running? | `sudo systemctl status verifier-engine verifier-web verifier-dispatcher --no-pager` |
| Follow a log | `sudo journalctl -u verifier-dispatcher -f` (or `-web`, `-engine`) |
| Restart everything | `sudo systemctl restart verifier-engine verifier-web verifier-dispatcher` |
| Change one user's limit | Website → Admin → Users |

---

## Part 3: Developer guide

### Tech stack

- **Next.js 16** (App Router), React 19, TypeScript, Tailwind CSS 4,
  shadcn/ui on Base UI.
  This Next.js version has breaking changes: `src/proxy.ts` replaces middleware,
  route `params` are async, and components use the `render` prop instead of
  `asChild`. Check `node_modules/next/dist/docs/` before relying on older patterns.
- **better-auth** for email/password, Google login, email verification, password
  reset, two-factor authentication and roles. The two-factor plugin only
  challenges password sign-ins; `src/lib/auth.ts` adds the same code challenge
  after Google sign-in.
- **Drizzle ORM** + `pg` on PostgreSQL. Migrations are plain SQL in `drizzle/`.
- **Dispatcher:** a standalone Node script run with `tsx`.
- **Engine:** Rust ([`check-if-email-exists`](https://github.com/code-withdarshan/check-if-email-exists)).
  The app only uses `POST /v1/check_email`, `/health` and `/v1/usage`.

### Run it locally

You need Node 22+, Docker and Git.

```bash
# 1. A local database
docker run -d --name verifier-devdb -p 127.0.0.1:5433:5432 \
  -e POSTGRES_USER=verifier -e POSTGRES_PASSWORD=devpass -e POSTGRES_DB=verifier \
  postgres:16-alpine

# 2. The engine, built from the engine repository
cd ../check-if-email-exists
docker build -f backend/Dockerfile -t reacher-backend:local .
docker run -d --name reacher-dev -p 127.0.0.1:8080:8080 \
  -e RCH__HEADER_SECRET=devsecret -e RCH__WORKER__ENABLE=false reacher-backend:local

# 3. The app
cd ../verifier-app
cp .env.example .env.local
#   DATABASE_URL=postgres://verifier:devpass@127.0.0.1:5433/verifier
#   BETTER_AUTH_SECRET=<openssl rand -hex 32>   DISPATCHER_TOKEN=<anything>
#   ENGINE_URL=http://127.0.0.1:8080            ENGINE_SECRET=devsecret
#   DISPATCHER_WAKE_URL=http://127.0.0.1:8787   APP_TIMEZONE=Asia/Kolkata
npm install
npm run db:migrate
npm run dev           # http://localhost:3000
npm run dispatcher    # second terminal
```

Leave `SMTP_PASS` empty: confirmation and reset links are printed in the
`npm run dev` terminal. Many home and office networks block port 25, so real
checks may come back "unknown" locally. That's expected. Everything else
(queue, caps, UI) still works.

### Project layout

| Path | What |
| --- | --- |
| `src/app/(auth)/` | Log in, sign up, verify email, forgot / reset password |
| `src/app/dashboard/` | Overview, single check (`verify`), bulk check, history (`jobs`), results (`jobs/[id]`), bounce reports (`feedback`), account |
| `src/app/admin/` | Platform stats, users, user detail, activity log |
| `src/app/api/` | JSON endpoints for the pages. All require a login. |
| `src/lib/auth.ts`, `roles.ts`, `admin-plugin.ts` | Login, roles and protected admin actions |
| `src/lib/jobs.ts` | Creating jobs and tasks, queue limits, pause / resume / stop |
| `src/lib/precheck.ts` | Free prechecks: format, typos, disposable, role |
| `src/lib/results.ts` | Turns engine answers into Safe / Risky / Invalid / Unknown and plain-English reasons |
| `src/lib/stats.ts`, `feedback.ts` | Platform totals, unknown-result causes, bounce reports and accuracy |
| `src/lib/google-*.ts`, `sheet-sync.ts` | Google sign-in, Picker and Sheets write-back |
| `src/db/*-schema.ts` | Database tables (Drizzle) |
| `dispatcher/index.ts` | The queue worker: fair claiming, pacing, retries, heartbeat, wake server |
| `dispatcher/sheets.ts` | Writes finished results back to Google Sheets |
| `drizzle/` | SQL migrations, applied in order |
| `scripts/` | `migrate.ts`, `bootstrap-super-admin.ts`, `diagnose-deployment.ts`, `diagnose-auth.ts` |
| `deploy/apache/` | Apache snippets for the Cloudflare setup |
| `patches/` | Engine patches for servers whose engine checkout lacks a fix |
| `tests/` | Node test runner tests (`*.test.cjs`) |

### How a check flows

1. The page calls `POST /api/verify` (single) or `POST /api/jobs` (bulk).
2. The server runs the prechecks, removes duplicates, and inserts a `job` plus one
   `task` per address with status `queued`. It then pings the dispatcher's wake URL.
3. The dispatcher claims tasks round-robin between users, single checks first.
   It charges `daily_usage` at claim time and paces checks per mail provider.
4. It calls the engine's `/v1/check_email` and saves the answer in the task.
   - Engine down or a network error: the task is requeued and the check refunded.
     The engine is probed again after 30 seconds.
   - A mail server's "try again later" (4xx): requeued with `retry_at` after
     10 and then 30 minutes, refunded while it waits.
5. The results page polls `/api/jobs/[id]/tasks`. Google Sheets jobs are written
   back by `dispatcher/sheets.ts`.

Rules to keep when changing the dispatcher:

- **Only one dispatcher runs at a time.** It holds a PostgreSQL advisory lock, which
  needs a direct, non-pooled connection.
- **Usage comes from `daily_usage`,** not from task timestamps. Every path that
  doesn't produce a real answer must refund.
- **Orphaned `running` tasks** are requeued and refunded at start-up and on every
  heartbeat.
- "Checker online" means a fresh heartbeat **and** a successful engine check.

### Changing the database

1. Edit `src/db/app-schema.ts` (or `auth-schema.ts`).
2. `npm run db:generate` creates a new SQL file in `drizzle/`. Review it.
3. Stop any dispatcher, then run `npm run db:migrate`. Always use this command,
   not `drizzle-kit migrate`: it sets the time zone for backfills and refuses to
   run while a dispatcher holds the lock.
4. In release notes, say that the migration must run **before** the new website
   and dispatcher start. New code fails against an unmigrated database.

`npm run db:studio` opens a database browser.

### Tests and checks

```bash
npm test          # unit tests
npm run lint
npm run build
```

Database tests (claims, caps, refunds, pause/stop, crash recovery, Super Admin
guard) run only when `TEST_DATABASE_URL` points to a **separate** PostgreSQL
admin connection with `CREATEDB`. They create and drop their own temporary
database:

```bash
TEST_DATABASE_URL='postgres://postgres:devpass@127.0.0.1:5433/postgres' npm test
```

Engine changes are tested in the engine repository:

```bash
cargo test -p check-if-email-exists --lib --locked
```

### Contributing

1. Branch from `main` (engine: `master`).
2. Keep changes small. Add or update tests in `tests/` for any queue, usage or
   permission change.
3. Run tests, lint and build before pushing.
4. If deployment changes (new migration, new setting, new service), update
   `.env.example` and the matching guide in `docs/`, and add a short
   "how to deploy this" note to the pull request.
5. Never commit `.env`, `.env.local` or any real secret.

---

## Part 4: Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Site doesn't load | DNS, host firewall or Nginx/Apache down. `sudo systemctl status nginx` |
| 502 Bad Gateway | Website not running. `sudo journalctl -u verifier-web -n 50` |
| **Checker offline** | Dispatcher stopped, can't reach the database, or the engine is down. `sudo journalctl -u verifier-dispatcher -n 50` |
| Checks stay **Waiting** | Daily cap reached, engine limit reached, engine down, or a "try again later" retry (log says `try later`). |
| Almost everything **Unknown** | Port 25 blocked, or the IP is on a blocklist (Spamhaus). |
| Gmail / Outlook / Yahoo **Unknown** | Reverse DNS missing or not matching `RCH__HELLO_NAME` (check IPv6 too). |
| "Sender verify failed" | `RCH__FROM_EMAIL` is not a real mailbox. |
| No sign-up emails | Wrong SMTP App Password or `SMTP_USER`. Check the website log. |
| "Invalid origin" at login | `BETTER_AUTH_URL` doesn't match the address in the browser. |
| Can't log in after a password reset | Follow [troubleshoot-login.md](troubleshoot-login.md). |
| Pages error right after an update | The migration didn't run. Stop the dispatcher, run `npm run db:migrate`, restart the website. |
| `db:migrate` refuses to run | A dispatcher is still running. Stop every instance. |
| Engine build killed ("signal 9") | Out of memory. Add swap. |

More detail: section 11 of [deploy-vps.md](deploy-vps.md) and the engine
repository's `docs/self-hosting/`.
