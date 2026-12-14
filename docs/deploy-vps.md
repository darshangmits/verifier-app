# Deploying on a VPS without Docker (Hostinger)

For the existing **Cloudflare -> Apache -> PM2** installation at
`verifier-app.iqonicdesign.net`, use [the Apache VPS update runbook](deploy-apache-cloudflare.md).
It includes the client-IP fix, queue limits, cancellation fixes and deployment checks.
The fresh-install guide below uses Nginx and systemd for the website.

This guide installs the whole Email Verifier on **one Ubuntu server**, without Docker.
It is written for a Hostinger KVM VPS but works on any Ubuntu 22.04 / 24.04 server.

```
Internet ──► Nginx (HTTPS, your domain) ──► Website / dashboard (Next.js, port 3000)
                                                 │
                                                 ▼
                                   PostgreSQL (the dashboard's database)
                                                 ▲
                     Dispatcher (fair queue) ────┘
                           │
                           ▼
                     Checker engine (Rust, port 8080) ── port 25 ──► other mail servers
```

**What each part is**

| Part | Code | What it does |
| --- | --- | --- |
| Website / dashboard | `verifier-app` repo | Sign-up, login, single and bulk checks, results, admin pages. Never checks emails itself. |
| PostgreSQL | installed from Ubuntu | Stores accounts, lists, results and the activity log. |
| Dispatcher | `verifier-app` repo (`dispatcher/`) | Takes waiting addresses from the database, fairly between users (2,000 per user per day by default), sends them to the engine, saves answers. |
| Checker engine | `check-if-email-exists` repo | Asks each address's mail server whether the mailbox exists, on port 25. Sends no email. |

Everything runs as `systemd` services: they start on boot and restart if they crash.
Only ports 22 (SSH), 80 and 443 are reachable from the internet; the engine, database and
dispatcher are only reachable from the server itself.

## Do I need a Reacher worker on the server?

**This VPS setup requires the verifier dispatcher, but no separate Reacher worker.**
Run the three application services defined below: `verifier-web`, `verifier-dispatcher`,
and `verifier-engine`, alongside PostgreSQL and Nginx.

| Component | Required by this guide? | Why |
| --- | --- | --- |
| Verifier dispatcher | Yes | Runs the website's queue, daily caps, retries and result storage. |
| Reacher engine | Yes, in direct mode | Checks each address through `POST /v1/check_email`. |
| Separate `reacher-worker` process/container | No | The dispatcher already schedules the website's single and bulk checks. |
| RabbitMQ and Reacher's separate result database | No | These belong to Reacher's own worker mode. The application's PostgreSQL database in step 3 is still required. |

Keep the engine setting in step 4.3:

```ini
RCH__WORKER__ENABLE=false
```

A bulk upload still works: the dispatcher takes addresses from the application's `task`
table and sends each one to the engine's single-check endpoint. It does not call Reacher's
`POST /v1/bulk` endpoint.

**Why your PC looks different:** the existing `reacher-public` Docker container was configured
with `RCH__WORKER__ENABLE=true`, so its engine process also runs a RabbitMQ consumer. That
configuration needs `reacher-queue` and `reacher-db`, but not the stopped test container named
`reacher-worker`. You do not need to copy that worker mode to this VPS setup.

If you deliberately choose Reacher's own bulk API or its separate basic-auth checker UI,
use the worker-enabled Docker Compose stack in the engine repository's `deploy/` directory.
That alternative includes RabbitMQ and an engine result database; its backend runs the
worker internally. It is a different deployment from the direct-mode VPS setup below.

**Replace these placeholders everywhere:**

| Placeholder | Example | What |
| --- | --- | --- |
| `verify.example.com` | `verify.mycompany.com` | The site's address |
| `YOUR_SERVER_IP` | `203.0.113.10` | The VPS's public IPv4 address (hPanel → VPS → Overview) |
| `you@example.com` | | Your email (HTTPS certificate notices, first admin) |

Time needed: about 1–2 hours, most of it waiting for the engine to compile.

> **Legend.** Each step has a **Why this matters** note. Steps marked **(critical)** break the
> service or ruin result quality if skipped.

---

## 0. Before you start (Hostinger)

### 0.1 Server size and operating system (critical)

- Plan **KVM 2 or bigger** (at least 2 GB RAM; 4 GB+ recommended).
- In hPanel → VPS → **OS & Panel → Operating System**, install **Ubuntu 24.04** (plain, no control panel).

> **Why this matters:** compiling the engine needs a lot of memory; on 1 GB it fails.
> Control-panel templates (CyberPanel, etc.) run their own web and mail servers that clash
> with this setup.

### 0.2 Log in

hPanel shows the **root password** and an SSH command, e.g. `ssh root@YOUR_SERVER_IP`
(or use hPanel's **Browser terminal**).

This guide uses `sudo`. As root it works as-is; you can also create a normal admin user:

```bash
adduser deploy && usermod -aG sudo deploy     # then log in as "deploy"
```

> **Why this matters:** working as a normal user with `sudo` limits damage from typos.
> Keep the root password safe; anyone with it controls the server.

### 0.3 Check that the server may send on port 25 (critical)

```bash
sudo apt-get update && sudo apt-get install -y netcat-openbsd
nc -vz -w 5 gmail-smtp-in.l.google.com 25
```

- `succeeded` / `open` → good, continue.
- Timeout → port 25 is blocked. Open a **Hostinger support ticket** asking to *unblock outgoing
  port 25 for email verification (no bulk sending)*. Continue only when the test passes.

> **Why this matters:** the engine works by talking to other mail servers on port 25. If it's
> blocked, almost every result is "unknown" and the service is useless.

### 0.4 Hostinger firewall (critical)

hPanel → VPS → **Security → Firewall**: either leave it without rules, or create rules that
**allow incoming TCP 22, 80 and 443**. Outgoing traffic must not be restricted.

> **Why this matters:** Hostinger's firewall sits in front of the server's own firewall (step 1).
> If it blocks 80/443, the site won't load and the HTTPS certificate (step 6) can't be issued.

### 0.5 Point your domain at the server

In your domain's DNS (Hostinger: hPanel → Domains → DNS / Nameservers):

| Type | Name | Value |
| --- | --- | --- |
| A | `verify` (for `verify.example.com`) | `YOUR_SERVER_IP` |

Check after a few minutes: `ping verify.example.com` shows your server's IP.

> **Why this matters:** HTTPS certificates and people's browsers find the server by this name.

### 0.6 Reverse DNS / PTR (critical for result quality)

hPanel → VPS → **Settings → PTR record** (or "Reverse DNS"): set it to `verify.example.com`
for the **IPv4** address, and for the **IPv6** address too if one is listed.
Check: `dig -x YOUR_SERVER_IP +short` → `verify.example.com.`

> **Why this matters:** big mail providers (Gmail, Outlook, Yahoo) only answer servers whose
> address points back to a real name that matches how the server introduces itself
> (`RCH__HELLO_NAME` in step 4.3). Missing or mismatched reverse DNS makes many results
> "unknown". Hostinger servers also use IPv6; without reverse DNS on IPv6, Gmail may refuse
> checks made over IPv6.

### 0.7 A real sender mailbox (critical for company domains)

Choose an email address **that exists and can receive mail**, ideally on your domain, e.g.
`check@yourcompany.com`. It goes into `RCH__FROM_EMAIL` in step 4.3. No email is ever sent
from it.

> **Why this matters:** some company mail servers verify the sender before answering. We saw
> this with goldenmace.com: with a made-up sender the answer was "Sender verify failed"
> (unknown); with a real mailbox it answered correctly.

### 0.8 Have ready

- Access to the two GitHub repositories:
  - engine: `code-withdarshan/check-if-email-exists`, branch **`master`** (after the pull request is merged);
  - dashboard: the `verifier-app` repository.
  If they're **private**, create a GitHub **fine-grained personal access token** with read access
  to both (GitHub → Settings → Developer settings) and use it as the password when cloning.
- A **Gmail App Password** for the account that sends sign-up and password-reset emails
  (Google Account → Security → 2-Step Verification → App passwords). Gmail allows about 500
  emails a day, plenty for sign-ups.

---

## 1. Prepare the server

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y git curl build-essential pkg-config libssl-dev ufw nginx dnsutils
sudo timedatectl set-timezone Asia/Kolkata
```

**Swap** (needed on 2 GB servers, harmless on bigger ones):

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**Server firewall:** allow only SSH and web traffic in:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw --force enable
sudo ufw status
```

**Service account** that runs the apps (cannot log in):

```bash
sudo useradd --system --create-home --home-dir /opt/verifier --shell /usr/sbin/nologin verifier
```

> **Why this matters:** swap stops the engine build from running out of memory. The firewall
> keeps the database, engine and dispatcher private even if one is misconfigured. The
> `verifier` account means a bug in the app can't touch the rest of the system.
> Allow OpenSSH **before** enabling ufw, or you lock yourself out.

---

## 2. Generate the secrets

```bash
echo "ENGINE_SECRET=$(openssl rand -hex 32)"
echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)"
echo "DISPATCHER_TOKEN=$(openssl rand -hex 24)"
echo "DB_PASSWORD=$(openssl rand -hex 16)"
```

Save the output in a password manager.

> **Why this matters:** `ENGINE_SECRET` stops anything else from using the engine;
> `BETTER_AUTH_SECRET` signs everyone's login sessions (if it leaks, sessions can be forged;
> if it changes, everyone is logged out); `DISPATCHER_TOKEN` protects the dispatcher's wake
> call; `DB_PASSWORD` protects all user data. Generate new ones for the server; never reuse
> values from a developer's PC, and never send them by chat or email.

---

## 3. PostgreSQL

```bash
sudo apt-get install -y postgresql
sudo systemctl enable --now postgresql
sudo -u postgres psql <<'SQL'
CREATE USER verifier WITH PASSWORD 'DB_PASSWORD_HERE';
CREATE DATABASE verifier OWNER verifier;
SQL
```

> **Why this matters:** this database is the only copy of accounts and results (see step 8
> for backups). Ubuntu's PostgreSQL only listens on the server itself by default; keep it that
> way. Never open port 5432 in any firewall.

---

## 4. The checker engine (Rust)

### 4.1 Install Rust

```bash
sudo chown -R verifier:verifier /opt/verifier
sudo -u verifier -H bash -c 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal'
```

### 4.2 Get the code and build

```bash
cd /opt/verifier
sudo -u verifier git clone https://github.com/code-withdarshan/check-if-email-exists.git engine
cd engine && sudo -u verifier git checkout master
sudo -u verifier -H bash -c 'cd /opt/verifier/engine && SQLX_OFFLINE=true ~/.cargo/bin/cargo build --release --bin reacher_backend'
```

This takes 10–30 minutes. The program ends up at `/opt/verifier/engine/target/release/reacher_backend`.

> **Why this matters:** `SQLX_OFFLINE=true` lets it compile without a database. Build as the
> `verifier` user so the files belong to the account that runs them. If the build is killed
> ("signal 9"), the server ran out of memory: check swap from step 1.

### 4.3 Engine settings

```bash
sudo tee /etc/verifier-engine.env >/dev/null <<'EOF'
# Only reachable from this server; the dispatcher calls it.
RCH__HTTP_HOST=127.0.0.1
RCH__HTTP_PORT=8080
RCH__HEADER_SECRET=ENGINE_SECRET_HERE
# How the engine introduces itself to mail servers. Must match the reverse DNS (step 0.6).
RCH__HELLO_NAME=verify.example.com
# A real mailbox you own (step 0.7). No email is sent from it.
RCH__FROM_EMAIL=check@yourcompany.com
# Speed limits for this server's IP address, shared by all users.
RCH__THROTTLE__MAX_REQUESTS_PER_MINUTE=10
RCH__THROTTLE__MAX_REQUESTS_PER_DAY=5000
# Queueing is done by the dispatcher, so the engine's own worker mode stays off.
RCH__WORKER__ENABLE=false
RUST_LOG=reacher=info
EOF
sudo chmod 600 /etc/verifier-engine.env
```

> **Why this matters:**
> - `127.0.0.1` keeps the engine private; if it were public, anyone could burn your IP's reputation.
> - `HELLO_NAME` and `FROM_EMAIL` are the two settings that decide whether strict mail servers
>   answer at all (steps 0.6 and 0.7).
> - The **throttle limits protect the server's IP**. Checking too fast gets the IP put on
>   blocklists (Spamhaus), after which Outlook, Yahoo and others refuse to answer. Raise them
>   slowly and watch the share of "unknown" results.

### 4.4 Run it as a service

```bash
sudo tee /etc/systemd/system/verifier-engine.service >/dev/null <<'EOF'
[Unit]
Description=Email Verifier - checker engine
After=network-online.target
Wants=network-online.target

[Service]
User=verifier
WorkingDirectory=/opt/verifier/engine/backend
EnvironmentFile=/etc/verifier-engine.env
ExecStart=/opt/verifier/engine/target/release/reacher_backend
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now verifier-engine
```

**Check it:**

```bash
sudo systemctl status verifier-engine --no-pager
curl -s http://127.0.0.1:8080/health; echo
curl -s -X POST http://127.0.0.1:8080/v1/check_email \
  -H "x-reacher-secret: ENGINE_SECRET_HERE" -H "content-type: application/json" \
  -d '{"to_email":"someone-made-up-12345@gmail.com"}' | grep -o '"is_reachable":"[a-z]*"'
```

Expected: `"is_reachable":"invalid"` within a few seconds.

> **Why this matters:** `WorkingDirectory` must be `engine/backend`, because the engine reads
> its default settings file (`backend_config.toml`) from there. If the test says `unknown`,
> look at the full answer (drop the `grep`): `IpBlacklisted` means the IP is on a blocklist,
> `NeedsRDNS` means step 0.6 isn't done, a timeout means port 25 is blocked.

---

## 5. The website / dashboard and the dispatcher (Node.js)

### 5.1 Install Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v      # v22.x
```

### 5.2 Get the code

```bash
cd /opt/verifier
sudo -u verifier git clone https://github.com/YOUR_ACCOUNT/verifier-app.git app
```

### 5.3 Settings (one file for website and dispatcher)

```bash
sudo -u verifier tee /opt/verifier/app/.env.local >/dev/null <<'EOF'
# Database
DATABASE_URL=postgres://verifier:DB_PASSWORD_HERE@127.0.0.1:5432/verifier

# Login system. BETTER_AUTH_URL must be exactly the address people type, with https.
BETTER_AUTH_SECRET=BETTER_AUTH_SECRET_HERE
BETTER_AUTH_URL=https://verify.example.com

# Sign-up and password-reset emails (Gmail App Password)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=yourgmail@gmail.com
SMTP_PASS=GMAIL_APP_PASSWORD_HERE
MAIL_FROM=Email Verifier <yourgmail@gmail.com>

# These emails become admins when they sign up
ADMIN_EMAILS=you@example.com

# Fair use: free checks per user per day, and when a "day" starts
DEFAULT_DAILY_CAP=2000
APP_TIMEZONE=Asia/Kolkata

# Website <-> dispatcher (same server, so the wake call stays local)
DISPATCHER_TOKEN=DISPATCHER_TOKEN_HERE
DISPATCHER_WAKE_URL=http://127.0.0.1:8787

# Dispatcher -> engine
ENGINE_URL=http://127.0.0.1:8080
ENGINE_SECRET=ENGINE_SECRET_HERE
DISPATCHER_CONCURRENCY=3
DISPATCHER_IDLE_POLL_MS=3000
DISPATCHER_HEARTBEAT_MS=60000
DISPATCHER_WAKE_PORT=8787
EOF
sudo chmod 600 /opt/verifier/app/.env.local
```

> **Why this matters:**
> - `BETTER_AUTH_URL` must match the browser address exactly (`https://…`, no trailing slash),
>   or logins fail with "Invalid origin" and email links point to the wrong place.
> - `ADMIN_EMAILS` only grants regular Admin at sign-up. Initialize a protected
>   [Super Admin](super-admin.md); only that role can grant further admin access.
> - `DEFAULT_DAILY_CAP` applies to new accounts; existing ones are changed in Admin → Users.
> - `ENGINE_SECRET` must be identical to the one in `/etc/verifier-engine.env`.
> - `chmod 600`: this file contains every secret; only the `verifier` account may read it.

### 5.4 Install, create the tables, build

```bash
cd /opt/verifier/app
sudo -u verifier npm ci
sudo -u verifier npm run db:migrate
sudo -u verifier npm run build
```

> **Why this matters:** `db:migrate` creates or updates the database tables. Run it on every
> update **before** restarting the website, or new code may look for tables that don't exist.
> `build` should end with the list of routes; any error here means the site won't start.

### 5.5 Website service

```bash
sudo tee /etc/systemd/system/verifier-web.service >/dev/null <<'EOF'
[Unit]
Description=Email Verifier - website
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=verifier
WorkingDirectory=/opt/verifier/app
Environment=NODE_ENV=production
ExecStart=/opt/verifier/app/node_modules/.bin/next start -H 127.0.0.1 -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
```

### 5.6 Dispatcher service

```bash
sudo tee /etc/systemd/system/verifier-dispatcher.service >/dev/null <<'EOF'
[Unit]
Description=Email Verifier - dispatcher (fair queue)
After=network-online.target postgresql.service verifier-engine.service
Wants=network-online.target

[Service]
User=verifier
WorkingDirectory=/opt/verifier/app
Environment=NODE_ENV=production
ExecStart=/opt/verifier/app/node_modules/.bin/tsx dispatcher/index.ts
Restart=always
RestartSec=5
# Let a running check finish before stopping.
TimeoutStopSec=90

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now verifier-web verifier-dispatcher
```

**Check both:**

```bash
sudo systemctl status verifier-web verifier-dispatcher --no-pager
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/login     # 200
sudo journalctl -u verifier-dispatcher -n 5 --no-pager                    # "engine ... status ok"
```

> **Why this matters:** the website listens only on `127.0.0.1`, so people can reach it only
> through Nginx and HTTPS (step 6). The dispatcher is what actually runs checks: if it's
> stopped, the dashboard shows **"Checker offline"** and checks wait in the queue.
> Its wake port 8787 stays private because of the firewall.

If the engine stops while the dispatcher is running, affected tasks return to the queue
without consuming usage or retry attempts. The dispatcher pauses new checks and probes
the engine again after 30 seconds. It resumes automatically when both `/health` and
authenticated API access succeed. Network failures, server errors and malformed results
do not exhaust retries and become `unknown`; a real `unknown` verdict is still saved.
The exception is an `unknown` caused by the mail server saying "try again later" (a 4xx
reply, such as greylisting). That task goes back in the queue with its check refunded and
is rechecked after 10 minutes, then 30; the third answer is saved.

---

## 6. Nginx and HTTPS

For login failures after a password reset, see [the read-only account diagnostic](troubleshoot-login.md).

```bash
sudo tee /etc/nginx/sites-available/verifier >/dev/null <<'EOF'
server {
    listen 80;
    server_name verify.example.com;

    client_max_body_size 10m;    # CSV uploads

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
EOF
sudo ln -sf /etc/nginx/sites-available/verifier /etc/nginx/sites-enabled/verifier
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d verify.example.com -m you@example.com --agree-tos --redirect -n
```

Open **https://verify.example.com**.

> **Why this matters:** passwords travel in every login, so the site must only be used over
> HTTPS; `--redirect` sends all plain-HTTP visitors to HTTPS. Certbot renews the certificate
> automatically. If certbot fails, the DNS record (0.5) or the Hostinger firewall (0.4) is the
> usual cause. `client_max_body_size` allows CSV uploads of up to 10 MB.

---

## 7. First login

1. Go to **https://verify.example.com/signup** and sign up with the email in `ADMIN_EMAILS`.
2. Click the link in the confirmation email → you're logged in as admin (the sidebar shows
   **Admin → Platform, Users, Activity log**).
3. The top bar shows **Checker online**.
4. **Single check** → `someone-made-up-12345@gmail.com` → **Invalid** in a few seconds.
5. **Bulk check** → paste 3–4 addresses → Start → the results page fills in.

No confirmation email? `sudo journalctl -u verifier-web -n 50 --no-pager` (usually a wrong
App Password).

> **Why this matters:** this proves every part works together: Gmail (sign-up email), database,
> website, dispatcher and engine.

---

## 8. Backups (critical)

```bash
sudo mkdir -p /var/backups/verifier && sudo chown postgres /var/backups/verifier
sudo tee /etc/cron.d/verifier-backup >/dev/null <<'EOF'
30 2 * * * postgres pg_dump -Fc verifier > /var/backups/verifier/verifier-$(date +\%F).dump && find /var/backups/verifier -name '*.dump' -mtime +14 -delete
EOF
```

Also turn on Hostinger's automatic **VPS backups/snapshots** (hPanel → VPS → Backups), and
copy `/var/backups/verifier` off the server from time to time.
Restore: `sudo -u postgres pg_restore -d verifier --clean FILE.dump`.

> **Why this matters:** the database holds every account and result. Backups kept only on the
> same server are lost with the server.

---

## 9. Updating to a new version

**Website / dispatcher:**

```bash
cd /opt/verifier/app
sudo -u verifier git pull
sudo -u verifier npm ci
sudo systemctl stop verifier-dispatcher
sudo -u verifier npm run db:migrate
sudo -u verifier npm run build
sudo systemctl restart verifier-web verifier-dispatcher
```

**Engine:**

```bash
cd /opt/verifier/engine
sudo -u verifier git pull
sudo -u verifier -H bash -c 'cd /opt/verifier/engine && SQLX_OFFLINE=true ~/.cargo/bin/cargo build --release --bin reacher_backend'
sudo systemctl restart verifier-engine
```

> **Why this matters:** stop all dispatchers before migrating and keep `APP_TIMEZONE` unchanged.
> The migration runner uses that time zone and a database lock. Migration `0003_backfill_daily_usage`
> restores usage from surviving task timestamps without lowering existing counts; attempts already
> overwritten by old rechecks cannot be reconstructed. Migrate before restarting the website.
> Restarting the engine resets its daily counter (kept in memory), so avoid restarting it
> many times a day.

---

## 10. Everyday commands

| Task | Command |
| --- | --- |
| Is everything running? | `sudo systemctl status verifier-engine verifier-web verifier-dispatcher --no-pager` |
| Live website log | `sudo journalctl -u verifier-web -f` |
| Live dispatcher log | `sudo journalctl -u verifier-dispatcher -f` |
| Live engine log | `sudo journalctl -u verifier-engine -f` |
| Restart everything | `sudo systemctl restart verifier-engine verifier-web verifier-dispatcher` |
| Change the platform's daily limit | edit `/etc/verifier-engine.env`, then `sudo systemctl restart verifier-engine` |
| Change one user's daily cap / suspend a user | Admin → Users in the website |
| Is the IP blocklisted? | https://check.spamhaus.org (enter the server IP) |

## 11. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Site doesn't load at all | Hostinger firewall (0.4) or DNS (0.5); `sudo systemctl status nginx` |
| "502 Bad Gateway" | Website not running: `sudo journalctl -u verifier-web -n 50` |
| "Checker offline" in the top bar | Dispatcher stopped or can't reach the database: `sudo journalctl -u verifier-dispatcher -n 50` |
| Checks stay "Waiting" | Engine limit reached (see dispatcher log), the user hit their daily cap, or the engine is down. A mail server's "try again later" also holds a check for 10, then 30 minutes; the dispatcher log says `try later` |
| Almost everything "unknown" | Port 25 blocked (0.3) or IP blocklisted (Spamhaus link above) |
| Outlook / Yahoo / Gmail "unknown" | Reverse DNS missing or not matching `RCH__HELLO_NAME` (0.6), including IPv6 |
| Microsoft 365 business domains all "unknown" | Engine older than the accuracy update, which reads `5.4.1 Recipient address rejected` as "no such recipient". See [the Apache runbook, section 6](deploy-apache-cloudflare.md#6-accuracy-update-backup-mx-status-codes-and-later-retries). |
| Outlook `4.5.3 Recipients belong to multiple regions ATTR38` | See the Outlook catch-all probe fix below; this response does not establish whether the mailbox exists. |
| An address is `safe` but actual mail bounces | See the SMTP confidence fix below. Inspect the bounce and the engine's original recipient replies. |
| A company domain says "Sender verify failed" | `RCH__FROM_EMAIL` is not a real mailbox (0.7) |
| No sign-up emails | Wrong Gmail App Password or `SMTP_USER`: website log |
| "Invalid origin" on login | `BETTER_AUTH_URL` doesn't match the browser address (must be `https://…`) |

### Outlook consumer addresses return ATTR38

The engine's SMTP path normally probes a random address for catch-all detection,
then the requested address in the same transaction. The original rules skip that
probe for some Hotmail domains, but miss Outlook/Live/MSN. Microsoft can reject the
second recipient with `4.5.3 ... ATTR38`. This is a likely trigger for that error;
an SMTP transcript or a fresh check after deployment is needed to confirm it.

The backend fix adds `SkipCatchAll` for the MX suffix `.olc.protection.outlook.com.`.
It covers Microsoft consumer accounts without disabling catch-all checks for
Microsoft 365 business domains (`.mail.protection.outlook.com.`).

Deploy the updated backend `core/src/rules.json` and `core/src/rules.rs`. If the
backend checkout does not already contain the fix, a copy is available at
[`patches/reacher-outlook-catchall.patch`](../patches/reacher-outlook-catchall.patch).
From the VPS **backend repository**, with the dashboard at `/srv/http/verifier-app`:

```bash
git apply --check /srv/http/verifier-app/patches/reacher-outlook-catchall.patch
git apply /srv/http/verifier-app/patches/reacher-outlook-catchall.patch
cargo test -p check-if-email-exists --lib rules::tests --locked
SQLX_OFFLINE=true cargo build --release --bin reacher_backend --locked
```

Apply the patch only once. If the backend already has the fix, skip both `git apply`
commands. Restart the **engine** with its existing service manager (systemd or PM2),
then recheck the affected addresses. The rules are compiled into the Rust binary,
so rebuilding the Next.js dashboard alone does not deploy this fix.

Keep results `unknown` if Microsoft still returns a temporary refusal. The fix
removes the extra recipient probe; it cannot guarantee Microsoft will disclose
every mailbox's status. Enabling the RabbitMQ worker does not change this SMTP
transaction logic.

### SMTP results say safe but actual mail bounces

The SMTP confidence fix prevents failed catch-all probes from being treated as
`is_catch_all: false`. Unresolved catch-all failures now return `unknown`. Temporary
recipient refusals and policy refusals also remain `unknown`; explicit mailbox
rejections remain `invalid`, confirmed catch-all domains remain `risky`, and an
explicit full-inbox reply for the target remains `risky`.

New results include `debug.smtp.probes`, with an `attempt`, a `stage` (`catch_all`
or `recipient`), and the original reply's `code` and `messages`, or a transport
`error` when no reply arrived. Replies from failed attempts remain in the result
even if a later attempt succeeds. Provider rules that skip catch-all checks are
identified by `debug.smtp.catch_all_skipped: true`.

Deploy the changed Rust backend sources, or apply
[`patches/reacher-smtp-confidence.patch`](../patches/reacher-smtp-confidence.patch)
once from the VPS **backend repository**. The dashboard checkout is assumed to be
`/srv/http/verifier-app`:

```bash
git apply --check /srv/http/verifier-app/patches/reacher-smtp-confidence.patch
git apply /srv/http/verifier-app/patches/reacher-smtp-confidence.patch
cargo test -p check-if-email-exists --lib smtp::connect::tests --locked
cargo test -p check-if-email-exists --lib smtp::parser::tests --locked
SQLX_OFFLINE=true cargo build --release --bin reacher_backend --locked
```

Skip the two `git apply` commands if the updated backend sources already include
the fix. Stop if the patch check or tests fail. Restart the existing **engine**
service: `sudo systemctl restart verifier-engine` for this guide's installation,
or `pm2 restart <actual-engine-process-name>` if the engine is managed by PM2.
Ensure that service uses the binary just built; a Docker installation must rebuild
and replace its engine image instead. This patch is independent of the Outlook
rule patch above.

Deploy the dashboard changes too. For the existing PM2 web installation:

```bash
cd /srv/http/verifier-app
npm ci
npm run build
pm2 restart verifier-web --update-env
```

The dashboard now says "SMTP check passed; delivery is not guaranteed", shows
the latest recipient-probe reply in **Server reply**, and leaves skipped
catch-all checks and unprobed target recipients unconfirmed in the details.
All probe replies are visible through **Show raw data**. No database migration is
needed. Existing saved results are unchanged: run a fresh check after deployment.

Retest the reported address and compare its new raw result with the complete
bounce response. If the fresh check is still `safe`, inspect the `recipient`
reply; acceptance during `RCPT TO` cannot guarantee acceptance of a complete
message or final delivery. The old JSON alone cannot establish which condition
caused the reported false positive.

## Notes

- **License:** the engine is AGPL. If other people use this service, your modified engine
  source code must be published (the GitHub repo being public covers this).
- **IP reputation is the service's most valuable asset.** Keep the throttle limits modest, and
  don't use this server's IP for sending bulk email.
- Keep `ENGINE_SECRET`, `BETTER_AUTH_SECRET`, `DISPATCHER_TOKEN`, the database password and the
  Gmail App Password private.
