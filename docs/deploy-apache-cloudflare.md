# Existing VPS: Cloudflare, Apache, PM2 and systemd

For Pause, Resume, Stop and duplicate rows, deploy migration `0007_bulk_controls`
and restart both the web app and dispatcher. See [Bulk verification controls](bulk-verification.md).

For the checker accuracy update (engine rebuild and migration `0006`), see
[section 6](#6-accuracy-update-backup-mx-status-codes-and-later-retries).

This release adds a protected owner role. Complete [Super Admin initialization](super-admin.md)
with your existing verified account during deployment, before restarting the website.

For Google login, follow [Google sign-in setup](google-sign-in.md) after deploying
the website. It lists the exact Google callback URL and required environment values.

For Google Sheets import and write-back (migration `0008_google_sheets`), follow
[Google Sheets setup](google-sheets.md) after Google sign-in works.

This runbook matches `https://verifier-app.iqonicdesign.net` and the dashboard checkout
at `/srv/http/verifier-app`:

```text
User -> Cloudflare proxy -> Apache :443 -> Next.js :3000 (managed by PM2)
                                            |
                                       PostgreSQL queue
                                            |
                                    Dispatcher (systemd)
                                            |
                                    Reacher :8788 (systemd) -> SMTP servers
```

PM2 manages the web process; Apache forwards HTTP directly to Next.js. The
dispatcher reads the shared database queue and calls Reacher. Keep the existing
Reacher systemd service and its port `8788`.

## 1. Restore the visitor IP through Apache

Better Auth reads `X-Real-IP`. Apache must overwrite it with the resolved visitor
address. Enable `mod_remoteip` and trust only Cloudflare's published networks for
`CF-Connecting-IP`, then use `mod_headers` to forward that resolved address.
Direct visitors cannot choose their IP by supplying that header.
See [Apache remoteip](https://httpd.apache.org/docs/2.4/mod/mod_remoteip.html) and
[request headers](https://httpd.apache.org/docs/2.4/mod/mod_headers.html).

On the VPS:

```bash
cd /srv/http/verifier-app
sudo a2enmod remoteip headers proxy proxy_http
sudo install -d /etc/apache2/verifier
sudo install -m 644 deploy/apache/cloudflare-real-ip.conf /etc/apache2/verifier/
sudo install -m 644 deploy/apache/next-proxy.conf /etc/apache2/verifier/
sudo apache2ctl -S
```

Use `apache2ctl -S` to find this site's active HTTPS virtual host. Keep its existing
certificate settings. Inside that **site's `<VirtualHost *:443>`**, replace the old
Next.js proxy/header directives with these includes (do not duplicate ProxyPass):

```apache
Include /etc/apache2/verifier/cloudflare-real-ip.conf
Include /etc/apache2/verifier/next-proxy.conf
```

Keep port 80 redirecting to HTTPS. In Cloudflare, use **Full (strict)** TLS with a
valid origin certificate; this HTTPS proxy snippet assumes Cloudflare reaches
Apache on 443. Keep the DNS record proxied. Review the bundled trusted ranges
against [Cloudflare IPv4](https://www.cloudflare.com/ips-v4) and
[IPv6](https://www.cloudflare.com/ips-v6) when updating the proxy configuration.
Do not enable `RemoteIPHeader` without the trusted-proxy list.

```bash
sudo apache2ctl configtest
sudo systemctl reload apache2
```

Reload only after `Syntax OK`. Scope the includes to this site's virtual host so
other sites on the VPS retain their own configuration.

## 2. Application environment and private ports

In the environment file used by the website, add:

```dotenv
AUTH_IP_HEADER=x-real-ip
MAX_PENDING_PER_USER=10000
MAX_PENDING_GLOBAL=100000
```

The queue limits count **queued + running** checks across all lists and single
checks. Rechecks use the job owner's allowance too. Duplicate and skipped rows do
not consume pending capacity. Requests that would exceed a limit return HTTP 429
without creating a partial job. Daily usage limits remain separate.

The dispatcher must use `ENGINE_URL=http://127.0.0.1:8788` and the same database and
`APP_TIMEZONE` as the website. The migration runner and dispatcher read `.env.local`
by default; if your file is `.env`, set `DOTENV_PATH=/srv/http/verifier-app/.env`
in the dispatcher systemd unit. Next.js reads `.env` itself.

In the existing PM2 definition for `verifier-web`, keep the working directory
`/srv/http/verifier-app` and set the npm arguments to:

```text
start -- --hostname 127.0.0.1 --port 3000
```

Reload the existing PM2 definition after editing it; avoid creating a second web
process. `pm2 restart` does not change stored command arguments. Confirm with
`sudo ss -ltnp` that port 3000 is on loopback. Keep database, dispatcher and Reacher
ports private too. An exposed Next.js port would allow clients to bypass Apache's
header overwrite. PM2's `--update-env` updates inherited variables; stale values
in a PM2 ecosystem file must be corrected there as well.

## 3. Deploy the queue fixes

First transfer/pull the updated frontend repository. Record `git rev-parse HEAD`
and check `git status --short` against the release you intend to deploy. Back up
the database using your existing backup procedure.

Find the actual unit names with `systemctl list-units --type=service --all`.
The commands below assume `verifier-dispatcher`; substitute its real unit name.
Use the same account that owns the existing PM2 process. This update does not
require rebuilding or restarting Reacher.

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

Run each command only after the previous one succeeds. If your actual env file
is `.env.local`, change `DOTENV_PATH` accordingly. Keep all dispatchers stopped
during migration; the migration runner refuses to proceed while one owns the
database lock. Migration `0004_pending_queue_index` adds the pending-work index;
`0005_super_admin_guard` protects the last active Super Admin. Replace the bootstrap
email above with your verified account. The command is safe to repeat for that owner.
The website is stopped during the in-place build to avoid mixing old and new
build files. If PM2 arguments changed in step 2, restart through that updated
definition instead of relying on the stored arguments above.

Cancellation now atomically stops queued tasks. In-flight checks may save a real
result, but failures and dispatcher recovery cannot requeue a cancelled job.
Startup also cancels old queued tasks left under cancelled jobs. Cancelled jobs
cannot use Recheck; a deliberate new submission uses the normal queue limits.

## 4. Verify this deployment

```bash
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/login
curl -fsS -o /dev/null -w '%{http_code}\n' https://verifier-app.iqonicdesign.net/login
pm2 describe verifier-web
sudo systemctl status verifier-dispatcher --no-pager
sudo journalctl -u verifier-dispatcher --since '10 minutes ago' --no-pager
pm2 logs verifier-web --lines 30 --nostream
```

Expect both login requests to return 200. Confirm PM2's working directory,
arguments and restart time; confirm the dispatcher unit points to this checkout.
The read-only diagnostic reports build ID, source fingerprints, applied migration
hashes, index presence, queue counts and the latest dispatcher heartbeat. It prints
no addresses, passwords or connection strings. `cancelled_job_queued` should be
zero; `cancelled_job_running` may briefly be nonzero while an existing check finishes.
`engine_ok` should be `true` with a recent `engine_checked_at` and heartbeat.
Files on disk alone cannot prove the running processes loaded them: check restart
times and process definitions too.

For client IPs, temporarily add this log format inside the same HTTPS virtual host:

```apache
LogFormat "%a peer=%{c}a forwarded=%{X-Real-IP}i %m %U %>s" verifier_ip
CustomLog /var/log/apache2/verifier-ip.log verifier_ip
```

After configtest/reload, open `/login` once on Wi-Fi and once on mobile data, and
perform a login from each. `%a` and `forwarded` should show the visitor address;
`peer` should be a Cloudflare address. Check **new** Better Auth logs for the
shared-IP-bucket warning. Old warnings remain in PM2 logs after a successful fix.
If visitor IPs are missing, check Cloudflare header transforms and Pseudo IPv4
settings. Remove the temporary log directives and reload after verification.

## 5. Recovery and database tests

Local regression tests use a separate PostgreSQL database, create a random test
database and drop only that test database on completion:

```bash
TEST_DATABASE_URL='postgres://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/postgres' npm test
```

The test role needs CREATEDB. Use a dedicated test PostgreSQL instance, not the
production database credentials. Tests cover cancellation races, concurrent queue
limits, rechecks, refunds, outages, restart recovery, migrations and dispatcher
locking. Without `TEST_DATABASE_URL`, PostgreSQL tests are skipped.

For a controlled VPS recovery check during a maintenance window:

1. Record the diagnostic output and your account's usage. Stop the actual Reacher
   systemd unit while leaving the dispatcher running. Submit a small list from
   your test account. Checks should wait; attempts and usage should not increase
   repeatedly while the engine is unavailable.
2. Cancel that list, restart the dispatcher, and rerun the diagnostic. The list
   must stay cancelled and have no queued tasks.
3. Submit a second small list and restart Reacher immediately. After the
   dispatcher's approximately 30-second health retry, that list should progress.
   Actual completed checks are charged once; genuine `unknown` verdicts still count.
4. Check fresh web/dispatcher/engine logs and restore all services even if a check
   fails. Compare the read-only diagnostic and account usage with the baseline.

This local regression suite does not establish that the VPS runs the new build.
The live restart, IP-log comparison and controlled outage check must be completed
on that server after deployment.

## 6. Accuracy update: backup MX, status codes and later retries

This update has two parts, deployed separately and in either order:

- **Engine (Reacher):** reads mailbox status codes before reply wording, recognizes
  Microsoft 365's `5.4.1 Recipient address rejected` as "no such recipient",
  and tries backup MX hosts when the preferred one can't be reached. Details:
  `docs/self-hosting/smtp-reply-codes-and-backup-mx.md` in the engine repository.
- **Dispatcher:** an `unknown` caused by a mail server's "try again later" (a 4xx
  reply, such as greylisting) goes back in the queue and is rechecked after 10
  minutes, then 30. The check is refunded while it waits; only the final answer is
  charged. Blocked-IP and missing-reverse-DNS answers are saved at once. Migration
  `0006_task_retry_at` adds the `task.retry_at` column this needs.

### Engine

Find the engine unit and its checkout with
`sudo systemctl cat <engine unit> | grep -E 'WorkingDirectory|ExecStart'`. From that
checkout, as the account that owns it, stopping if a command fails:

```bash
git pull
cargo test -p check-if-email-exists --lib --locked -- smtp::
SQLX_OFFLINE=true cargo build --release --bin reacher_backend --locked
sudo systemctl restart <engine unit>
```

The website does not need rebuilding for the engine part.

### Dispatcher and migration

Both the new dispatcher and the new website read `task.retry_at`. **Run the
migration before building or restarting either one.** A website built from this
release against an unmigrated database fails on every page that lists tasks
(single check, results, admin) with PostgreSQL `errorMissingColumn`; the browser
only shows an error digest number. The migration runner refuses to proceed while
a dispatcher holds the lock, so stop it first.

```bash
cd /srv/http/verifier-app
sudo systemctl stop verifier-dispatcher
pm2 stop verifier-web
git pull
npm ci
DOTENV_PATH=/srv/http/verifier-app/.env npm run db:migrate
npm run build
pm2 restart verifier-web --update-env
sudo systemctl start verifier-dispatcher
pm2 save
node --import tsx scripts/diagnose-deployment.ts
```

Use the env file your installation actually has for `DOTENV_PATH`. The diagnostic
should list `0006_task_retry_at` as applied. If the website already shows errors
after an out-of-order deploy, stop the dispatcher, run the migration and restart
the website; no rebuild is needed.

### Confirm

- `sudo journalctl -u verifier-dispatcher --since '1 hour ago' --no-pager | grep 'try later'`
  shows each deferred address with its wait and attempt number.
- Deferred tasks stay `queued` with a future `retry_at`. A single check that gets
  deferred shows the page's "It stays queued" message; its answer appears under
  Recent checks.
- In a fresh result's raw data, each `debug.smtp.probes` entry now has an `mx_host`.
- A made-up address at a Microsoft 365 business domain (MX ending in
  `.mail.protection.outlook.com.`) with edge blocking returns `invalid` instead of
  `unknown`. Tenants without edge blocking accept every address and stay `risky`.

Saved results don't change; recheck older `unknown` rows to benefit.
