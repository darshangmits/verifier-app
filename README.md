# Email Verifier

Free email verification website built around the Reacher engine
(`check-if-email-exists`). People sign up, check single addresses or upload
lists, and download the results. Admins manage users, daily limits and see
platform activity.

**New here? Start with the [complete guide](docs/GUIDE.md)**: using the site,
installing and deploying it, and developing it, all in one place.

The protected `super_admin` role manages Admin accounts and permissions. Deploy
migration `0005` and [initialize your verified owner account](docs/super-admin.md)
before using account-management controls. Regular Admins manage normal users only.

## How it fits together

```
Visitors ──► Website (Next.js, e.g. on Vercel)
                │  writes jobs, reads results
                ▼
          Postgres (e.g. Neon): users, jobs, results, activity
                ▲  takes work, writes answers (outgoing connections only)
                │
PC ──►   Dispatcher (dispatcher/, Docker)  ◄── wake ping via a Cloudflare quick tunnel
                │  fair queue: users take turns, daily cap per user
                ▼
          Verification engine (reacher-public container, port 25)
```

- The website never talks to the engine. It only needs the database.
- If the PC is off, people can still sign up and queue checks; they run when it's back.
- Each user has a daily cap (default 2,000); admins can change it per user.

## Local development

Requirements: Node 22+, Docker, and the engine running (see the engine repo's `deploy/`).

```sh
cp .env.example .env.local        # fill in the values
docker run -d --name verifier-devdb -p 127.0.0.1:5433:5432 \
  -e POSTGRES_USER=verifier -e POSTGRES_PASSWORD=... -e POSTGRES_DB=verifier postgres:16-alpine
npm install
npm run db:migrate                # creates the tables
npm run dev                       # website on http://localhost:3000
npm run dispatcher                # in a second terminal; needs ENGINE_URL, ENGINE_SECRET
```

Without `SMTP_PASS`, confirmation and reset links are printed in the dev terminal.

## Deploying

1. **Database (Neon):** use the direct connection string for migrations and the dispatcher,
   and the pooled string for the website. Run `DATABASE_URL=... APP_TIMEZONE=Asia/Kolkata npm run db:migrate`
   from this folder with all dispatchers stopped.
2. **Website (Vercel):** import the GitHub repo, add every variable from `.env.example`
   (with `BETTER_AUTH_URL` set to the site's address), and deploy.
3. **Dispatcher (on the PC with the engine):**

   ```sh
   docker build -f dispatcher/Dockerfile -t verifier-dispatcher:local .
   cp dispatcher/.env.example dispatcher/.env     # fill in; same DATABASE_URL and DISPATCHER_TOKEN
   docker run -d --name verifier-tunnel --network reacher-public --restart unless-stopped \
     cloudflare/cloudflared:latest tunnel --no-autoupdate --metrics 0.0.0.0:2000 \
     --url http://verifier-dispatcher:8787
   docker run -d --name verifier-dispatcher --network reacher-public --restart unless-stopped \
     --env-file dispatcher/.env verifier-dispatcher:local
   ```

   The dispatcher publishes the tunnel's address in the database, and the website uses
   it to start new work immediately. A brand-new tunnel address can take a couple of
   minutes to become reachable; until then work starts at the next idle poll.

After changing `src/db/*-schema.ts`: `npm run db:generate`, stop all dispatchers, then
`npm run db:migrate` with the same `APP_TIMEZONE` as the app, and restart the dispatcher.
Use this migration command instead of calling `drizzle-kit migrate` directly: it sets the
backfill time zone and refuses to run while a dispatcher holds the database lock.

Run `npm test` for regression tests. Set `TEST_DATABASE_URL` to a local PostgreSQL admin
connection to also run the database tests; they create and remove their own temporary database.

## Where things are

| Path | What |
| --- | --- |
| `src/app/(auth)` | Log in, sign up, confirm email, forgot / reset password |
| `src/app/dashboard` | Overview, single check, bulk check, history, results, account |
| `src/app/admin` | Platform stats, users (caps, suspend, admin role), activity log |
| `src/app/api` | JSON endpoints used by the pages (all require a login) |
| `src/lib/precheck.ts` | Free checks before verification: format, typos, disposable, role |
| `src/lib/results.ts` | Plain-English reasons and summaries from engine answers |
| `dispatcher/index.ts` | Fair queue worker that feeds the engine |
| `drizzle/` | Database migrations |

Deployment guides: [docs/deploy-vercel-neon.md](docs/deploy-vercel-neon.md) (free: Vercel + Neon + your PC) and [docs/deploy-vps.md](docs/deploy-vps.md) (one Ubuntu server, no Docker).
