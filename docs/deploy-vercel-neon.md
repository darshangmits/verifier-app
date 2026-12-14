# How the backend works, and deploying on Vercel + Neon

For the live **Cloudflare -> Apache -> PM2** VPS installation, follow
[the Apache deployment and verification runbook](deploy-apache-cloudflare.md).

Part 1 explains how the pieces work together. Part 2 is the step-by-step deployment
using free services: **Vercel** (website), **Neon** (database) and **your PC**
(the checker, which needs port 25).

---

# Part 1 — How the backend works

## The four pieces

```
                         ┌────────────────────────── Vercel ──────────────────────────┐
  Visitors ── HTTPS ──►  │  Website (Next.js): pages + API routes + login system      │
                         └───────────────┬───────────────────────────────┬────────────┘
                                         │ reads/writes                  │ "wake up" ping
                                         ▼                               │ (HTTPS, secret token)
                         ┌──────────── Neon ─────────────┐               │
                         │  PostgreSQL database          │               │
                         │  users · sessions · jobs ·    │               │
                         │  tasks · activity · settings  │               │
                         └───────────────▲───────────────┘               │
                                         │ takes work, writes answers    │
                         ┌────────── Your PC (Docker) ───┼───────────────▼────────────┐
                         │  Dispatcher (fair queue) ◄────┘   Cloudflare quick tunnel   │
                         │        │                                                   │
                         │        ▼                                                   │
                         │  Checker engine (reacher-public) ── port 25 ──► mail servers│
                         └────────────────────────────────────────────────────────────┘
```

| Piece | Where | Job |
| --- | --- | --- |
| **Website** | Vercel | Every page people see, the login system, and small API routes the pages call. It never checks emails itself. |
| **Database** | Neon | The single source of truth: accounts, every job and address, results, activity log. |
| **Dispatcher** | Your PC | Takes waiting addresses from the database one at a time, fairly between users, sends them to the checker and saves the answers. |
| **Checker engine** | Your PC | Talks to mail servers on port 25 to find out whether a mailbox exists. Vercel can't do this: it blocks port 25 and stops functions after a short time. |

The website and the PC **never connect to each other directly** for data. They only share the
database. The only direct call is an optional "wake up" ping so new work starts at once.

## Dispatcher versus Reacher worker

**The verifier dispatcher is required. A separate container named `reacher-worker` is not.**
The dispatcher owns the website's queue and calls `POST /v1/check_email` for both single
checks and every address in a bulk list.

The engine can run in either of these configurations:

| Engine mode | Setting | Extra services needed |
| --- | --- | --- |
| Direct mode, used by the [VPS guide](deploy-vps.md) | `RCH__WORKER__ENABLE=false` | No RabbitMQ or separate Reacher result database. The application's PostgreSQL database is still required. |
| Reacher worker mode, used by the existing PC setup | `RCH__WORKER__ENABLE=true` | RabbitMQ and Reacher's result database, currently `reacher-queue` and `reacher-db`. The worker runs inside `reacher-public`. |

The steps below reuse the existing `reacher-public` container. If you keep its worker mode,
keep `reacher-queue` and `reacher-db` running too. The stopped `reacher-worker` container on
the separate test network is not part of this flow.

For a new server following the VPS guide, use direct mode and run `verifier-dispatcher`
alongside the engine. Reacher's own worker mode is only needed if you choose its queue-backed
API, such as `POST /v1/bulk`; the website's bulk uploads do not require it.

## What's in the database

| Table | Holds |
| --- | --- |
| `user`, `session`, `account`, `verification` | Accounts, logins, password hashes, email-confirmation and reset tokens (managed by the login library, better-auth). `user.daily_cap` is each person's daily limit; `user.role` is `super_admin`, `admin` or `user`; `user.banned` means suspended. |
| `job` | One row per single check or uploaded list: owner, name, extra CSV column names, total, status (`queued` → `running` → `done`, or `cancelled`). |
| `task` | One row per address in a job: the email, the contact's other CSV columns, status (`queued`, `running`, `done`, `skipped`, `cancelled`), the verdict (`safe`, `risky`, `invalid`, `unknown`) and the checker's full answer. `retry_at` holds a queued task back until a mail server's "try again later" has had time to clear. |
| `activity` | Log of sign-ups, logins, jobs, admin actions (shown in Admin → Activity log). |
| `daily_usage` | Checks charged per user per day. The dispatcher adds one when it starts a check and refunds it if the checker didn't do it (rate-limited, unreachable). Daily caps, the top-bar counter and the charts all read this table, so re-checks and retries are counted on the day they happen. |
| `setting` | The dispatcher's heartbeat: last seen time, whether it's paused, whether the checker engine answered, and its wake address. |

Every query for user data filters by the signed-in user's id, so one account can never read
another's jobs. Admins are the exception (they can open any job for support).

## Flow 1 — Signing up

```
Browser ─ sign-up form ─► Website ─► creates user (not confirmed) in Neon
                              └────► sends "Confirm your email" via Gmail
Person clicks the link ───► Website ─► marks email confirmed, logs them in ─► Dashboard
```

- Passwords are stored hashed (scrypt), never in plain text.
- Until the email is confirmed, logging in is refused and a new link is sent.
- Addresses listed in `ADMIN_EMAILS` get the admin role when they sign up.
- Initialize the first protected [Super Admin](super-admin.md) after migration `0005`;
  regular Admins can manage normal users, while Super Admins control admin roles.
- Forgot password works the same way: a one-hour link by email.

## Flow 2 — A single check

```
1. Browser: POST /api/verify {email}
2. Website: creates a job (kind "single") with one task, priority 10, status "queued"
3. Website: pings the dispatcher's wake address ("there's work")  ← optional, best effort
4. Dispatcher: claims the task, calls the checker, saves the verdict, marks the job done
5. Browser: asks GET /api/jobs/:id every second until done, then shows the result
```

Typical time: 2–10 seconds. If the PC is off, the task simply waits in the database and runs
when the PC is back; the page tells the person it's queued. The same happens when the
address's mail server says "try again later": the check is repeated after 10 minutes (see the
table below), and the answer appears under Recent checks.

## Flow 3 — A bulk list

```
1. Browser: reads the CSV itself, finds the email column, keeps the other columns,
   runs the free pre-check (format, typos, disposable, role) and shows what will be skipped
2. Browser: POST /api/jobs {name, columns, contacts, skipKinds}
3. Website: re-runs the pre-check on the server (never trusts the browser), removes
   duplicates, stores 1 job + up to 10,000 tasks (skipped ones marked "skipped", free)
4. Dispatcher works through the queued tasks (see the fair queue below)
5. Results page: every 3 seconds asks for progress + only the rows that changed since
   last time; stops asking when nothing is waiting
6. Downloads: GET /api/jobs/:id/export?filter=usable|safe|invalid|unknown|all builds a CSV
   on the server with the original columns + result columns
```

People can close the page; the work continues because it lives in the database.

## The fair queue (inside the dispatcher)

Every time a slot is free (3 at once by default), the dispatcher picks the next task with one
database query:

1. Look at every user who has waiting tasks. Tasks held for a later retry (`retry_at` in the
   future) don't count yet, and neither do list addresses whose mail provider is resting
   (see pacing below).
2. Drop users who are **suspended** or have **reached today's cap** (today's `daily_usage`
   for them, counted from midnight in `APP_TIMEZONE`, ≥ `daily_cap`).
3. **Single checks and API calls first** (priority 10 before lists at 0).
4. Among the rest, the user **served longest ago goes first**, so a 10,000-address list
   can't block someone who uploads 50 addresses after it.
5. Mark that one task `running`, charge one check to today's usage (same database
   transaction), and send it to the checker.

**Pacing.** Checking fast gets the server's IP throttled or blocked by mail providers, after
which results turn `unknown`. So checks start:

| Limit | Default |
| --- | --- |
| Overall | At most one every 6 seconds (`DISPATCHER_MIN_GAP_MS=6000`, 10 a minute) |
| Gmail / Googlemail | One list address every 20 seconds |
| Outlook, Hotmail, Live, MSN | One list address every 30 seconds |
| Yahoo, Ymail, AOL | One list address every 30 seconds |
| Any other domain | One list address every 15 seconds per domain |

While one provider waits its turn, addresses at other domains keep going. Single checks skip
the per-provider wait. A 10,000-address list takes at least about 17 hours; one made up
mostly of Gmail addresses takes about 2 to 3 days. Pace state lives in the dispatcher's
memory and starts fresh when it restarts.

**Automatic slow-down.** When a provider refuses for now, blocks the IP, stalls, or can't be
connected to, its list addresses rest for 2 minutes, doubling up to 30 on each further
refusal. After 3 results in a row where no mail server could be connected to (typically the
hosting provider throttling outgoing port 25), all checking pauses for 10 minutes, doubling up
to 60. Any answer from a mail server resets these. The dispatcher log says
`slowing down <provider>` and `pause … mail servers can't be reached`.

Answers from the checker:

| Checker answers | Dispatcher does |
| --- | --- |
| A result | Saves it; if the job has nothing left waiting, marks the job `done` |
| `unknown` because the mail server said "try again later" (a 4xx reply, e.g. greylisting), or no mail server could be connected to | Puts the task back, refunds the check and holds it (`task.retry_at`) for 10 minutes, then 30. The third attempt's answer is saved. Blocked-IP and missing-reverse-DNS answers are saved at once, because waiting won't change them. An idle dispatcher wakes itself when a held task is due. |
| "Too many requests per minute" | Puts the task back and refunds the check, pauses for the time the checker asked |
| "Daily limit reached" | Puts the task back and refunds the check, pauses up to 15 minutes, then tries again |
| Engine unreachable, timeout, HTTP 401/403/404/408/5xx, or malformed result | Keeps the task queued, refunds usage and the attempt, and pauses dispatch until health and authenticated access recover. Probes again after 30 seconds, independently of idle polling and heartbeats. |
| Other rejected HTTP requests | Refunds usage and retries up to 3 times with a pause and health check; then saves "unknown" with the error |

An outage does not turn queued addresses into `unknown` results. An actual verification
result of `unknown` is still saved and counted as a completed check.

**Tasks stuck as `running`.** The dispatcher remembers which tasks it is working on. Any other
task marked `running` (left behind by a crash, the PC switching off, or a database write that
failed after a check) is put back in the queue with its check refunded: at start-up, and on
every heartbeat after a one-minute grace period. Result storage and job completion now share
one transaction; the sweep also completes jobs whose tasks were already finished by older code.

**Only one dispatcher.** The dispatcher holds a database lock (a Postgres advisory lock) while
it runs. If a second copy is started against the same database, it logs *"another dispatcher is
running … waiting to take over"* and does nothing until the first one stops. The lock needs a
**direct** database connection, which is why the dispatcher uses Neon's direct (not pooled)
connection string. If that connection drops, the dispatcher exits and Docker starts it again.

**Two kinds of limit apply:**

- **Per user:** `daily_cap` (default 2,000), shown in the top bar. Admins can change it per user.
- **Whole platform:** the checker's own limits (10 per minute, 5,000 per day on your PC).
  All users share these; the fair queue decides who goes next.

## Heartbeat, "Checker online" and waking up

- The dispatcher writes a **heartbeat** into the `setting` table every few minutes, including
  whether the engine passed its health and authenticated API checks (or returned a valid
  verification result). HTTP errors and malformed results mark it unhealthy; rate limiting
  means it is online but paused. The website shows **"Checker online"** only if the heartbeat
  is recent (fewer than two missed) **and** the engine has a recent positive report; otherwise
  **"Checker offline"**, and it tells people their checks will run when it's back. Admin → Platform says which of the two is the problem.
- If the engine stops answering between heartbeats, the dispatcher reports it immediately
  instead of waiting for the next heartbeat.
- Neon's free database **goes to sleep when nobody uses it** and every query wakes it (using
  up free compute time). So when there's no work the dispatcher only looks at the database
  rarely (every 15 minutes in the settings below).
- To keep checks fast anyway, the dispatcher runs a tiny **wake endpoint** behind a Cloudflare
  quick tunnel. It writes the tunnel's address into the `setting` table; when someone starts a
  check, the website calls that address with a secret token and the dispatcher starts at once.
- The tunnel address changes whenever the PC or the tunnel restarts; the dispatcher publishes
  the new one automatically. A brand-new address can take 1–2 minutes to work; checks started
  in that window wait for the next idle look.

The wake endpoint only accepts the secret `DISPATCHER_TOKEN` and can only say "look for work";
it exposes no data.

## Security summary

- Everything is behind login except the landing page and the sign-up/login pages.
- Every data request checks the signed-in user and their id; suspended users are refused.
- Admin pages and admin actions check the admin role on the server.
- The checker is never exposed to the internet; only the dispatcher on the same PC talks to it.
- Secrets live only in Vercel's environment settings and in files on your PC, never in Git.

---

# Part 2 — Deploying on Vercel + Neon

Time needed: about 45 minutes.

## What you need

- GitHub account with the `verifier-app` code pushed to a repository.
- The checker engine running on your PC (`reacher-public` container, as today). If it uses
  worker mode, its `reacher-queue` and `reacher-db` dependencies must also be running.
- Docker Desktop on the PC.
- A Gmail account with an **App Password** (Google Account → Security → 2-Step Verification →
  App passwords) for sign-up and reset emails.

## Step 1 — Create the secrets

On your PC, in Git Bash:

```bash
echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)"
echo "DISPATCHER_TOKEN=$(openssl rand -hex 24)"
```

Save both in a password manager. The checker's secret already exists in
`%USERPROFILE%\.reacher\secret.txt`.

## Step 2 — Neon (the database)

1. Sign up at **neon.tech** (GitHub login is fine).
2. **Create project** → name `verifier` → Postgres 16 or newer → region closest to your users
   (e.g. *Asia Pacific (Singapore)* for India) → Create.
3. On the project dashboard click **Connect**. You'll use two connection strings:
   - **Pooled** (host contains `-pooler`) → for Vercel.
   - **Direct** (turn "Connection pooling" off) → for migrations and the dispatcher.
   Both look like `postgresql://USER:PASSWORD@HOST/neondb?sslmode=require`.
4. Create the tables, from the `verifier-app` folder on your PC:

   ```bash
   DATABASE_URL="PASTE_DIRECT_CONNECTION_STRING" APP_TIMEZONE=Asia/Kolkata npm run db:migrate
   ```

   It should end with "migrations applied successfully". In Neon's **Tables** view you should
   now see `user`, `job`, `task`, `activity`, `setting` and others.

## Step 3 — Vercel (the website)

1. Sign up at **vercel.com** with GitHub.
2. **Add New → Project** → import the `verifier-app` repository. Framework: **Next.js**
   (detected automatically). Leave build settings as they are.
3. Before deploying, open **Environment Variables** and add:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon **pooled** connection string |
   | `BETTER_AUTH_SECRET` | from step 1 |
   | `BETTER_AUTH_URL` | `https://YOUR-PROJECT.vercel.app` (fix it after the first deploy if the name differs) |
   | `SMTP_HOST` | `smtp.gmail.com` |
   | `SMTP_PORT` | `465` |
   | `SMTP_USER` | your Gmail address |
   | `SMTP_PASS` | the Gmail App Password |
   | `MAIL_FROM` | `Email Verifier <your Gmail address>` |
   | `ADMIN_EMAILS` | your email (becomes admin at sign-up) |
   | `DEFAULT_DAILY_CAP` | `2000` |
   | `APP_TIMEZONE` | `Asia/Kolkata` |
   | `DISPATCHER_TOKEN` | from step 1 |

   Do **not** set `DISPATCHER_WAKE_URL`; the website reads the wake address from the database.
4. Click **Deploy**. When it finishes, note the address (e.g. `https://verifier-app-abc.vercel.app`).
   If it differs from `BETTER_AUTH_URL`, update that variable and **Redeploy**.
5. Put the website next to the database: **Project → Settings → Functions → Function Region**
   → choose the region nearest your Neon region (e.g. Singapore `sin1` or Mumbai `bom1`) →
   Save → Redeploy. Every page makes several database queries, so this matters for speed.

## Step 4 — The dispatcher on your PC

1. Build the image (from the `verifier-app` folder):

   ```bash
   docker build -f dispatcher/Dockerfile -t verifier-dispatcher:local .
   ```

2. Create `dispatcher/.env` (copy `dispatcher/.env.example`) with:

   ```ini
   DATABASE_URL=PASTE_NEON_DIRECT_CONNECTION_STRING
   ENGINE_URL=http://reacher-public:8080
   ENGINE_SECRET=CONTENTS_OF_.reacher/secret.txt
   DISPATCHER_TOKEN=SAME_AS_ON_VERCEL
   APP_TIMEZONE=Asia/Kolkata
   DISPATCHER_CONCURRENCY=3
   # Look at the database rarely when idle so Neon can sleep; the website wakes us.
   DISPATCHER_IDLE_POLL_MS=900000
   DISPATCHER_HEARTBEAT_MS=900000
   CLOUDFLARED_METRICS_URL=http://verifier-tunnel:2000
   ```

3. Start the tunnel and the dispatcher (they restart on their own after a reboot):

   ```bash
   docker rm -f verifier-tunnel verifier-dispatcher 2>/dev/null
   docker run -d --name verifier-tunnel --network reacher-public --restart unless-stopped \
     cloudflare/cloudflared:latest tunnel --no-autoupdate --metrics 0.0.0.0:2000 \
     --url http://verifier-dispatcher:8787
   docker run -d --name verifier-dispatcher --network reacher-public --restart unless-stopped \
     --env-file dispatcher/.env verifier-dispatcher:local
   ```

4. Check it:

   ```bash
   docker logs verifier-dispatcher
   ```

   You should see `engine http://reacher-public:8080: {"status":"ok"…}`. Within a minute, Neon's
   `setting` table has a row `dispatcher` with a `wakeUrl` like `https://….trycloudflare.com`.

## Step 5 — First login and test

1. Open `https://YOUR-PROJECT.vercel.app/signup`, sign up with the email in `ADMIN_EMAILS`,
   and click the link in the confirmation email.
2. The top bar should show **Checker online**.
3. **Single check** → try `someone-made-up-12345@gmail.com` → **Invalid** in a few seconds.
4. **Bulk check** → paste 3–4 addresses → Start → the results page fills in.
5. The sidebar shows **Admin** (Platform, Users, Activity log).

## Step 6 (optional) — Your own domain

Vercel → Project → **Settings → Domains** → add `verify.yourdomain.com` and create the DNS
record it shows. Then set `BETTER_AUTH_URL=https://verify.yourdomain.com` and redeploy.

## Updating later

For this upgrade, stop **all** dispatcher containers before migrating (for the usual single
container: `docker stop verifier-dispatcher`). Use the direct connection and the same
`APP_TIMEZONE` as the app. The migration command refuses to run while a dispatcher owns the
lock. Deploy the website, rebuild/restart the dispatcher, then check its status.

Migration `0003_backfill_daily_usage` restores counts from surviving task start timestamps,
using that time zone. It preserves any higher counts already in `daily_usage`. Previously
overwritten attempts cannot be reconstructed from the remaining task rows.

| What changed | Do this |
| --- | --- |
| Website code | `git push` — Vercel deploys automatically |
| Database structure (`src/db/*-schema.ts`) | Generate and commit the migration with `npm run db:generate`. Stop all dispatchers, then run `DATABASE_URL="NEON_DIRECT" APP_TIMEZONE=Asia/Kolkata npm run db:migrate` **before** deploying the new website and restarting the dispatcher |
| Dispatcher code | Rebuild the image (step 4.1) and rerun the `docker run` for `verifier-dispatcher` |
| A user's daily cap | Admin → Users |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "Checker offline" in the top bar | PC off, Docker not running, or dispatcher stopped: `docker logs verifier-dispatcher` |
| Checks wait several minutes after the PC restarts | New tunnel address not reachable yet; it fixes itself within ~2 minutes |
| Everything "unknown" | Checker problem (port 25 blocked, or IP blocklisted); Outlook/Yahoo are always "unknown" from a home connection |
| No confirmation email | Wrong `SMTP_USER` / `SMTP_PASS` on Vercel; see Vercel → Project → Logs |
| "Invalid origin" when logging in | `BETTER_AUTH_URL` doesn't exactly match the address in the browser |
| Pages slow | Vercel function region far from the Neon region (step 3.5) |

## Free-plan limits to keep in mind

- **Vercel Hobby** is for non-commercial projects. A free tool fits; charging money later
  means moving to a paid plan.
- **Neon free** has a storage limit (0.5 GB at the time of writing) and a monthly compute
  allowance. Each checked address stores the checker's full answer (a few KB), so a few
  hundred thousand results fit; check Neon's dashboard for usage and current limits.
- **Your PC** must be on for checks to run, and the platform shares the checker's
  5,000-per-day and 10-per-minute limits across all users.
