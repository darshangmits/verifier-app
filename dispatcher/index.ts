/**
 * Dispatcher: runs on the machine that can send SMTP (port 25).
 *
 * It takes queued tasks from the app database, one user at a time (fair
 * queue, daily cap per user), sends each address to the verification engine
 * and stores the answer. It only makes outgoing connections, except for an
 * optional small /wake endpoint the web app pings so new work starts at once.
 *
 * Exactly one dispatcher may run against a database. A second one waits on a
 * Postgres advisory lock and takes over only when the first one goes away.
 */
import { promises as dns } from "node:dns";
import { createServer } from "node:http";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { sendActionEmail } from "../src/lib/mail";
import { startSheetSync } from "./sheets";
import { open as openSecret } from "../src/lib/secret-box";
import { sendWebhook } from "../src/lib/webhook-send";

config({ path: process.env.DOTENV_PATH || ".env.local" });

const env = (name: string, fallback?: string) => {
	const v = process.env[name] ?? fallback;
	if (v === undefined) throw new Error(`Missing ${name}`);
	return v;
};

const ENGINE_URL = env("ENGINE_URL", "http://127.0.0.1:8080").replace(/\/$/, "");
const ENGINE_SECRET = env("ENGINE_SECRET", "");
const CONCURRENCY = Number(env("DISPATCHER_CONCURRENCY", "3"));
const IDLE_POLL_MS = Number(env("DISPATCHER_IDLE_POLL_MS", "3000"));
const WAKE_PORT = Number(env("DISPATCHER_WAKE_PORT", "8787"));
const TOKEN = env("DISPATCHER_TOKEN");
const TIMEZONE = env("APP_TIMEZONE", "UTC");
// How often to tell the app "still here". Keep it long on a database that
// sleeps when idle (Neon), since every write wakes it up.
const HEARTBEAT_MS = Number(env("DISPATCHER_HEARTBEAT_MS", "60000"));
// Optional: cloudflared metrics address; its quick-tunnel hostname becomes the wake URL.
const TUNNEL_METRICS = process.env.CLOUDFLARED_METRICS_URL;
const MAX_ATTEMPTS = 3;
const ENGINE_RETRY_MS = 30_000;
// Waits before rechecking an address whose mail server said "try again later"
// (greylisting usually clears within minutes), by attempt number.
const LATER_RETRY_MS = [10 * 60_000, 30 * 60_000];
// Pacing keeps the server's IP from being throttled or blocked by mail providers.
// Checks start at most this often overall (10 a minute, the engine's own limit)...
const MIN_GAP_MS = Number(env("DISPATCHER_MIN_GAP_MS", "6000"));
// ...and at most this often per mail provider. Large providers throttle per IP,
// so their domains share one pace; any other domain gets its own.
const PROVIDERS = [
	{ key: "google", pattern: "^(gmail|googlemail)\\.com$", gapMs: 20_000 },
	{ key: "microsoft", pattern: "^(hotmail|outlook|live|msn|windowslive|passport)\\.[a-z.]+$", gapMs: 30_000 },
	{ key: "yahoo", pattern: "^((yahoo|ymail|rocketmail)\\.[a-z.]+|aol\\.com|aim\\.com)$", gapMs: 30_000 },
	{ key: "yandex", pattern: "^(yandex\\.(ru|com|by|kz|ua|com\\.tr)|ya\\.ru|narod\\.ru)$", gapMs: 20_000 },
	// GMX blocks IPs that check too often.
	{ key: "gmx", pattern: "^(gmx\\.[a-z.]+|web\\.de|mail\\.com)$", gapMs: 30_000 },
	{ key: "proton", pattern: "^(proton\\.me|protonmail\\.(com|ch)|pm\\.me)$", gapMs: 20_000 },
	{ key: "fastmail", pattern: "^fastmail\\.(com|fm)$", gapMs: 20_000 },
];
// Hosting providers serve thousands of customer domains from the same mail
// servers, so a customer domain shares its provider's pace. Matched on the
// domain's MX hosts; a provider without its own consumer domains gets HOSTED_GAP_MS.
const MAIL_HOSTS = [
	{ key: "google", mx: /\.(google|googlemail)\.com\.?$/i },
	{ key: "microsoft", mx: /\.outlook\.com\.?$/i },
	{ key: "yahoo", mx: /\.yahoodns\.net\.?$/i },
	{ key: "yandex", mx: /\.yandex\.(ru|net)\.?$/i },
	{ key: "zoho", mx: /\.zoho(mail)?\.[a-z.]+?\.?$/i },
	{ key: "ovh", mx: /\.ovh\.net\.?$/i },
	{ key: "ionos", mx: /\.(ionos\.[a-z.]+?|1and1\.[a-z.]+?|kundenserver\.de|perfora\.net)\.?$/i },
	{ key: "hostinger", mx: /\.hostinger\.[a-z.]+?\.?$/i },
	{ key: "godaddy", mx: /\.secureserver\.net\.?$/i },
	{ key: "gmx", mx: /\.(gmx\.net|web\.de|mail\.com)\.?$/i },
	{ key: "proton", mx: /\.protonmail\.ch\.?$/i },
	{ key: "fastmail", mx: /\.messagingengine\.com\.?$/i },
	{ key: "namecheap", mx: /\.(privateemail\.com|jellyfish\.systems)\.?$/i },
	{ key: "rackspace", mx: /\.emailsrvr\.com\.?$/i },
	{ key: "migadu", mx: /\.migadu\.com\.?$/i },
	{ key: "purelymail", mx: /\.purelymail\.com\.?$/i },
];
const HOSTED_GAP_MS = 15_000;
const DOMAIN_GAP_MS = 15_000;
// Customer domains remembered per hosting provider, to keep its pause pattern short.
const MAX_HOSTED_DOMAINS = 500;
const MX_LOOKUP_MS = 5_000;
// When a provider refuses or can't be reached, it rests for this long, doubling each time.
const BACKOFF_MIN_MS = 2 * 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
// When connections to mail servers keep timing out everywhere (usually the hosting
// provider throttling port 25), all checking rests for this long, doubling each time.
const GLOBAL_BACKOFF_MIN_MS = 10 * 60_000;
const GLOBAL_BACKOFF_MAX_MS = 60 * 60_000;
// Timeouts at this many different providers, with no answer from any server in
// between, mean our own connection is blocked. One dead domain only rests itself.
const UNREACHABLE_PROVIDERS = 3;
const CONNECT_FAILURE = /TCP connect timed out|connection refused|connection reset|network is unreachable|no route to host/i;
// Any fixed number shared by all dispatchers; identifies the single-instance lock.
const LOCK_KEY = 7_421_190_001;

const pool = new Pool({ connectionString: env("DATABASE_URL"), max: CONCURRENCY + 2 });

type Claimed = { id: number; job_id: string; user_id: string; email: string; attempts: number; day: string; priority: number };

/** Tasks this process is working on. Anything else marked "running" is orphaned. */
const inFlight = new Set<number>();
let pausedUntil = 0;
let pumping = false;
let idleTimer: NodeJS.Timeout | null = null;
let stopping = false;
let ownsLock = false;
/** Last known state of the engine: null until the first check. */
let engine: { ok: boolean; error: string | null; at: string } | null = null;
let engineRetryAt = 0;
let engineFailureVersion = 0;
let engineHealthCheck: Promise<void> | null = null;
let warnedNoAppUrl = false;
/** The engine's latest report on its sending setup (reverse DNS, blocklists, port 25). */
let selfCheck: { status: string; ip: string | null; checkedAt: string; findings: { name: string; status: string; detail: string }[] } | null = null;
/** When deferred tasks become due; an idle pump wakes for the earliest. */
let retryDue: number[] = [];
/** Earliest time the next check may start (overall pace). */
let nextStartAt = 0;
/** Per-provider pace: SQL domain pattern, earliest next start, current rest period. */
const pace = new Map<string, { pattern: string; nextAt: number; backoff: number }>();
// Domain → hosting provider key (null: hosted elsewhere), and each provider's customer domains.
const hostOfDomain = new Map<string, string | null>();
const domainsOfHost = new Map<string, string[]>();
/** Providers whose servers timed out since a mail server last answered. */
const timedOutProviders = new Set<string>();
/** Tasks whose connections timed out since then; their attempts are refunded if it turns out we are blocked. */
let timedOutTasks: number[] = [];
let globalBackoff = 0;
/** Set while our own outgoing port 25 looks blocked; shown to users and admins. */
let mailBlocked: { since: string; reason: string } | null = null;
/** When admins were last emailed about a block (at most one per ALERT_EVERY_MS), and whether that block is still open. */
let blockAlertedAt = 0;
let blockAlertOpen = false;
/** When a mail server last answered us at all. */
let lastAnswerAt = 0;
// A self-check that can't reach port 25 only stops checking when no mail server answered for this long.
const SELF_CHECK_TRUST_MS = 15 * 60_000;
const ALERT_EVERY_MS = 6 * 60 * 60_000;

const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args);
const TODAY = `(now() AT TIME ZONE $1)::date`;

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
	const c = await pool.connect();
	try {
		await c.query("BEGIN");
		const out = await fn(c);
		await c.query("COMMIT");
		return out;
	} catch (err) {
		await c.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		c.release();
	}
}

/**
 * Picks the next task: among users with queued work who are under today's cap,
 * the one served longest ago goes first; higher-priority tasks (single checks,
 * API calls) go before lists. Charges the check to today's usage in the same
 * transaction.
 */
async function claim(): Promise<Claimed | null> {
	return tx(async (c) => {
		const { rows } = await c.query<Claimed>(
			`WITH cand AS (
				SELECT DISTINCT ON (t.user_id) t.id, t.user_id, t.priority
				FROM task t
				JOIN job j ON j.id = t.job_id
				WHERE t.status = 'queued' AND j.status IN ('queued', 'running')
					AND (t.retry_at IS NULL OR t.retry_at <= now())
					-- Lists skip domains whose provider is resting; single checks don't wait.
					AND (t.priority > 0 OR NOT (coalesce(substring(lower(t.email) from '@([^@]*)$'), '') ~ ANY($2::text[])))
				-- Addresses never tried go first; "try again later" retries wait for the rest of the
				-- list (and at least their retry_at), giving the mail server more time to accept them.
				ORDER BY t.user_id, t.priority DESC, t.attempts > 0, t.id
			), elig AS (
				SELECT c.id, c.priority,
					(SELECT max(s.started_at) FROM task s WHERE s.user_id = c.user_id) AS last_served
				FROM cand c
				JOIN "user" u ON u.id = c.user_id
				LEFT JOIN daily_usage d ON d.user_id = c.user_id AND d.day = ${TODAY}
				WHERE coalesce(u.banned, false) = false
					AND coalesce(d.used, 0) < u.daily_cap
			)
			SELECT t.id, t.job_id, t.user_id, t.email, t.attempts + 1 AS attempts, t.priority,
				to_char(${TODAY}, 'YYYY-MM-DD') AS day
			FROM elig e JOIN task t ON t.id = e.id JOIN job j ON j.id = t.job_id
			WHERE t.status = 'queued' AND j.status IN ('queued', 'running')
				AND (t.retry_at IS NULL OR t.retry_at <= now())
			ORDER BY e.priority DESC, e.last_served NULLS FIRST, t.id
			LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,
			[TIMEZONE, restingPatterns()],
		);
		const task = rows[0];
		if (!task) return null;
		// Every writer locks the job before its tasks; cancellation cannot slip
		// between selecting this task and charging it.
		const claimed = await c.query(
			`UPDATE task SET status = 'running', started_at = now(), attempts = attempts + 1
			WHERE id = $1 AND status = 'queued'`, [task.id],
		);
		if (!claimed.rowCount) return null;
		await c.query(
			`INSERT INTO daily_usage (user_id, day, used) VALUES ($1, $2, 1)
			ON CONFLICT (user_id, day) DO UPDATE SET used = daily_usage.used + 1`,
			[task.user_id, task.day],
		);
		await c.query(`UPDATE job SET status = 'running' WHERE id = $1 AND status = 'queued'`, [task.job_id]);
		return task;
	});
}

/** Saves the result and completion together; a failed write rolls both back. */
async function saveResult(task: Claimed, reachable: string, result: unknown, refund = false) {
	await tx(async (c) => {
		// Serialize completions within a job, including its final concurrent tasks.
		const { rows } = await c.query(`SELECT status FROM job WHERE id = $1 FOR UPDATE`, [task.job_id]);
		// A failed final attempt must stop with its cancelled job. Real results
		// from checks already in progress are still retained and charged normally.
		const cancelled = refund && rows[0]?.status === 'cancelled';
		const { rowCount } = cancelled ? await c.query(
			`UPDATE task SET status = 'cancelled', reachable = NULL, result = NULL,
			started_at = NULL, finished_at = now() WHERE id = $1 AND status = 'running'`, [task.id],
		) : refund ? await c.query(
			`UPDATE task SET status = 'failed', reachable = NULL, result = $2, finished_at = now()
			WHERE id = $1 AND status = 'running'`, [task.id, result],
		) : await c.query(
			`UPDATE task SET status = 'done', reachable = $2, result = $3, finished_at = now()
			WHERE id = $1 AND status = 'running'`,
			[task.id, reachable, result],
		);
		if (refund && rowCount) {
			await c.query(`UPDATE daily_usage SET used = greatest(used - 1, 0) WHERE user_id = $1 AND day = $2`, [task.user_id, task.day]);
		}
		await c.query(
			`UPDATE job SET status = 'done', finished_at = now()
			WHERE id = $1 AND status IN ('queued', 'running', 'paused')
				AND NOT EXISTS (SELECT 1 FROM task WHERE job_id = $1 AND status IN ('queued', 'running'))`,
			[task.job_id],
		);
	});
}

/** Repairs jobs left unfinished by older dispatchers or interrupted actions. */
async function finishReadyJobs() {
	if (!ownsLock) return;
	await pool.query(
		`UPDATE job j SET status = 'done', finished_at = now()
		WHERE j.status IN ('queued', 'running', 'paused')
			AND NOT EXISTS (SELECT 1 FROM task t WHERE t.job_id = j.id AND t.status IN ('queued', 'running'))`,
	);
}

/**
 * Emails owners who asked to hear when their list finished. A list that ends
 * within two minutes was most likely watched, so it gets no email. Marked as
 * sent before sending: a failure costs one email, never a duplicate.
 */
async function sendFinishedEmails() {
	if (!ownsLock) return;
	const appUrl = process.env.BETTER_AUTH_URL?.replace(/\/$/, "");
	const { rows } = await pool.query<{ id: string; name: string; email: string; total: number } & Record<"safe" | "risky" | "invalid" | "unknown" | "failed", number>>(
		`SELECT j.id, j.name, j.total, u.email,
			count(*) FILTER (WHERE t.status = 'done' AND t.reachable = 'safe')::int AS safe,
			count(*) FILTER (WHERE t.status = 'done' AND t.reachable = 'risky')::int AS risky,
			count(*) FILTER (WHERE t.status = 'done' AND t.reachable = 'invalid')::int AS invalid,
			count(*) FILTER (WHERE t.status = 'done' AND t.reachable = 'unknown')::int AS unknown,
			count(*) FILTER (WHERE t.status = 'failed')::int AS failed
		FROM job j JOIN "user" u ON u.id = j.user_id JOIN task t ON t.job_id = j.id
		WHERE j.notify_email AND j.status = 'done' AND NOT coalesce(u.banned, false)
			AND j.finished_at > now() - interval '1 day'
			AND j.finished_at > j.created_at + interval '2 minutes'
			AND (j.notified_at IS NULL OR j.notified_at < j.finished_at)
		GROUP BY j.id, u.email
		LIMIT 20`,
	);
	if (!rows.length) return;
	if (!appUrl) {
		if (!warnedNoAppUrl) log("finished-list emails skipped: BETTER_AUTH_URL is not set");
		warnedNoAppUrl = true;
		return;
	}
	for (const j of rows) {
		const { rowCount } = await pool.query(
			`UPDATE job SET notified_at = now() WHERE id = $1 AND (notified_at IS NULL OR notified_at < finished_at)`, [j.id],
		);
		if (!rowCount) continue;
		const n = (v: number) => v.toLocaleString("en-US");
		const parts = [`${n(j.safe)} safe`, `${n(j.risky)} risky`, `${n(j.invalid)} invalid`, `${n(j.unknown)} unknown`]
			.concat(j.failed ? [`${n(j.failed)} could not be checked`] : []);
		try {
			await sendActionEmail({
				to: j.email,
				subject: `Your list is ready: ${j.name.slice(0, 80)}`,
				intro: `“${j.name}” (${n(j.total)} addresses) has finished: ${parts.join(", ")}. Download the usable addresses or check the rest again from the results page.`,
				button: "View results",
				url: `${appUrl}/dashboard/jobs/${j.id}`,
				outro: "You asked to be emailed when this list finished. Untick “Email me when it's done” on your next upload to stop these emails.",
			});
			log(`emailed ${j.email}: list ${j.id} finished`);
		} catch (err) {
			log(`finished-list email to ${j.email} failed`, (err as Error).message);
		}
	}
}

/** Waits before webhook retries 2–6 (the first try is right away). */
const WEBHOOK_BACKOFF_MINUTES = [1, 5, 30, 120, 360];

/**
 * POSTs "job.finished" to owners' webhooks: lists (not single checks) that
 * finished in the last three days and haven't been delivered since. A failed
 * delivery is retried with growing gaps, up to six tries for each finish.
 */
async function sendWebhooks() {
	if (!ownsLock) return;
	const secret = process.env.BETTER_AUTH_SECRET ?? "";
	const appUrl = process.env.BETTER_AUTH_URL?.replace(/\/$/, "") ?? "";
	const { rows } = await pool.query<{
		id: string; name: string; kind: string; total: number; created_at: Date; finished_at: Date; attempts: number;
		user_id: string; url: string; sealed: string; counts: Record<string, number> | null;
	}>(
		`SELECT j.id, j.name, j.kind, j.total, j.created_at, j.finished_at, j.webhook_attempts AS attempts,
			j.user_id, w.url, w.secret AS sealed,
			(SELECT jsonb_object_agg(s, n) FROM (
				SELECT CASE WHEN t.status = 'done' THEN coalesce(t.reachable, 'unknown') ELSE t.status END AS s, count(*)::int AS n
				FROM task t WHERE t.job_id = j.id GROUP BY 1) c) AS counts
		FROM job j JOIN webhook w ON w.user_id = j.user_id JOIN "user" u ON u.id = j.user_id
		WHERE j.status = 'done' AND j.kind <> 'single' AND NOT coalesce(u.banned, false)
			AND j.finished_at > now() - interval '3 days'
			-- Lists that finished before the webhook was set up aren't sent.
			AND j.finished_at > w.created_at
			AND (j.webhook_sent_at IS NULL OR j.webhook_sent_at < j.finished_at)
			AND j.webhook_attempts <= $1
			AND (j.webhook_retry_at IS NULL OR j.webhook_retry_at <= now())
		ORDER BY j.finished_at
		LIMIT 10`,
		[WEBHOOK_BACKOFF_MINUTES.length],
	);
	for (const j of rows) {
		const wait = WEBHOOK_BACKOFF_MINUTES[j.attempts] ?? null;
		// Recorded before sending, so a crash mid-send never repeats it at once.
		await pool.query(
			`UPDATE job SET webhook_attempts = webhook_attempts + 1,
				webhook_retry_at = CASE WHEN $2::int IS NULL THEN NULL ELSE now() + $2::int * interval '1 minute' END
			WHERE id = $1`,
			[j.id, wait],
		);
		let signingSecret: string;
		try {
			signingSecret = openSecret(j.sealed, secret);
		} catch {
			await pool.query(`UPDATE webhook SET last_attempt_at = now(), last_status = NULL, last_error = $2 WHERE user_id = $1`,
				[j.user_id, "The signing secret can't be read; create a new one on the Developers page."]);
			continue;
		}
		const counts = j.counts ?? {};
		const result = await sendWebhook(j.url, signingSecret, "job.finished", {
			job: {
				id: j.id, name: j.name, kind: j.kind, total: j.total,
				createdAt: j.created_at.toISOString(), finishedAt: j.finished_at.toISOString(),
				counts,
				usable: (counts.safe ?? 0) + (counts.risky ?? 0),
			},
			links: appUrl ? {
				results: `${appUrl}/dashboard/jobs/${j.id}`,
				rows: `${appUrl}/api/jobs/${j.id}/tasks`,
				csv: `${appUrl}/api/jobs/${j.id}/export?filter=all`,
				usableCsv: `${appUrl}/api/jobs/${j.id}/export?filter=usable`,
			} : null,
		});
		if (result.ok) await pool.query(`UPDATE job SET webhook_sent_at = now(), webhook_retry_at = NULL WHERE id = $1`, [j.id]);
		await pool.query(`UPDATE webhook SET last_attempt_at = now(), last_status = $2, last_error = $3 WHERE user_id = $1`,
			[j.user_id, result.status, result.error]);
		log(`webhook for list ${j.id}: ${result.ok ? `delivered (${result.status})` : `failed, try ${j.attempts + 1}: ${result.error}`}`);
	}
}

/**
 * Puts a claimed task back in the queue and refunds the check (the engine did
 * not do it, or its answer is being retried). `countAttempt` keeps the attempt
 * for the retry limit; `retryInMs` keeps the task back for that long.
 */
async function putBack(task: Claimed, countAttempt: boolean, retryInMs = 0) {
	await tx(async (c) => {
		const { rows } = await c.query(`SELECT status FROM job WHERE id = $1 FOR UPDATE`, [task.job_id]);
		const cancelled = rows[0]?.status === 'cancelled' || rows[0]?.status === 'done';
		const { rowCount } = await c.query(
			`UPDATE task SET status = CASE WHEN $3 THEN 'cancelled' ELSE 'queued' END,
			started_at = NULL, finished_at = CASE WHEN $3 THEN now() ELSE NULL END,
			attempts = greatest(attempts - $2, 0),
			retry_at = CASE WHEN $4::int > 0 THEN now() + $4::int * interval '1 millisecond' END
			WHERE id = $1 AND status = 'running'`,
			[task.id, countAttempt ? 0 : 1, cancelled, retryInMs],
		);
		if (rowCount) {
			await c.query(`UPDATE daily_usage SET used = greatest(used - 1, 0) WHERE user_id = $1 AND day = $2`, [task.user_id, task.day]);
		}
	});
}

function pause(ms: number, reason: string) {
	pausedUntil = Math.max(pausedUntil, Date.now() + ms);
	log(`pause ${Math.round(ms / 1000)}s: ${reason}`);
}

/** "Rate limit per minute exceeded, please wait 41.2s" → milliseconds. */
function parseWait(message: string): number {
	const m = message.match(/wait ([\d.]+)(ms|s)/);
	if (!m) return 30_000;
	return Math.ceil(Number(m[1]) * (m[2] === "ms" ? 1 : 1000)) + 500;
}

/** Records whether the engine answers; reports a change right away. */
function setEngine(ok: boolean, error: string | null = null) {
	const changed = engine?.ok !== ok;
	if (!ok) engineFailureVersion++;
	engineRetryAt = ok ? 0 : Date.now() + ENGINE_RETRY_MS;
	engine = { ok, error, at: new Date().toISOString() };
	if (changed && ownsLock && !stopping) {
		log(ok ? "engine is answering" : `engine problem: ${error}`);
		void heartbeat();
	}
}

/** Infrastructure failures leave the address queued without consuming a retry or a check. */
async function waitForEngine(task: Claimed, error: string) {
	setEngine(false, error);
	await putBack(task, false);
	log(`kept queued ${task.email}: ${error}`);
}

async function verify(task: Claimed) {
	let res: Response;
	let text: string;
	try {
		res = await fetch(`${ENGINE_URL}/v1/check_email`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-reacher-secret": ENGINE_SECRET },
			body: JSON.stringify({ to_email: task.email }),
			signal: AbortSignal.timeout(180_000),
		});
		text = await res.text();
	} catch (err) {
		return waitForEngine(task, `engine unreachable: ${(err as Error).message}`);
	}
	if (res.status === 429) {
		// A reply from an older in-flight request must not clear a newer outage.
		if (engine?.ok !== false) setEngine(true);
		let msg = text;
		try { msg = JSON.parse(text).error ?? text; } catch {}
		// Throttled: the engine didn't check, so it isn't charged or counted as an attempt.
		await putBack(task, false);
		// Over the engine's daily limit: look again in 15 minutes at most.
		return pause(/per day/i.test(msg) ? Math.min(parseWait(msg), 15 * 60_000) : parseWait(msg), msg);
	}
	if (!res.ok) {
		const error = `engine answered ${res.status}: ${text.slice(0, 200)}`;
		if ([401, 403, 404, 408].includes(res.status) || res.status >= 500) {
			return waitForEngine(task, error);
		}
		setEngine(false, error);
		return failOrRetry(task, error);
	}

	let result: EngineResult;
	try {
		result = JSON.parse(text);
		if (!result || !["safe", "risky", "invalid", "unknown"].includes(result.is_reachable)) {
			throw new Error("Missing verification verdict");
		}
	} catch {
		return waitForEngine(task, "engine sent an invalid verification result");
	}
	if (engine?.ok !== false) setEngine(true);
	const outcome = smtpOutcome(result);
	if (result.mx?.records?.length) learnMailHost(domainOf(task.email), result.mx.records);
	const timedOut = outcome === "unreachable" && connectTimedOut(result);
	const wasBlocked = !!mailBlocked;
	if (timedOut) timedOutTasks.push(task.id);
	adjustPace(task.email, outcome, timedOut);
	if (timedOut && mailBlocked) {
		// Our own connection is blocked: keep the address waiting without using up its tries.
		timedOutTasks = timedOutTasks.filter((id) => id !== task.id);
		await putBack(task, false);
		if (!wasBlocked) await refundTimedOut();
		log(`kept queued ${task.email}: mail servers can't be reached from here`);
		return;
	}
	if (task.attempts < MAX_ATTEMPTS && askedToRetryLater(result, outcome)) {
		const wait = LATER_RETRY_MS[Math.min(task.attempts, LATER_RETRY_MS.length) - 1];
		// Only the final answer is charged, so this check is refunded.
		await putBack(task, true, wait);
		retryDue.push(Date.now() + wait);
		const why = outcome === "unreachable" ? "could not reach the mail server" : "mail server said";
		log(`${why} try later; rechecking in ${wait / 60_000} min (${task.attempts}/${MAX_ATTEMPTS}) ${task.email}`);
		return;
	}
	await saveResult(task, result.is_reachable, result);
}

type EngineResult = {
	is_reachable: string;
	smtp?: { description?: string };
	mx?: { records?: string[] };
	debug?: { smtp?: { probes?: { response?: { code?: string }; error?: string }[] } };
};

type Outcome = "ok" | "slow-down" | "unreachable";

/**
 * What a result says about how the mail provider treats us: "unreachable" when no
 * mail server could even be connected to, "slow-down" when one refused for now,
 * blocked us or stalled, and "ok" when it answered.
 */
function smtpOutcome(result: EngineResult): Outcome {
	if (result.is_reachable !== "unknown") return "ok";
	// The server answered; it just refused our sender address. Not a throttle.
	if (result.smtp?.description === "SenderRejected") return "ok";
	const probes = result.debug?.smtp?.probes ?? [];
	if (probes.length && probes.every((p) => !p.response && CONNECT_FAILURE.test(p.error ?? ""))) return "unreachable";
	const last = probes.at(-1);
	if (result.smtp?.description || last?.response?.code?.startsWith("4") || /transient:|timed? ?out/i.test(last?.error ?? "")) {
		return "slow-down";
	}
	return "ok";
}

/**
 * Every connection timed out. Unlike a refusal or a reset, which only a working
 * network can deliver, this is what a blocked outgoing port 25 looks like.
 */
function connectTimedOut(result: EngineResult): boolean {
	const probes = result.debug?.smtp?.probes ?? [];
	return probes.length > 0 && probes.every((p) => !p.response && /TCP connect timed out/i.test(p.error ?? ""));
}

/** Unknown only because the mail server said "try again later" or couldn't be reached for now. */
function askedToRetryLater(result: EngineResult, outcome: Outcome): boolean {
	// A blocked IP or missing reverse DNS won't clear by waiting.
	if (result.is_reachable !== "unknown" || result.smtp?.description) return false;
	if (outcome === "unreachable") return true;
	const last = result.debug?.smtp?.probes?.at(-1);
	return Boolean(last?.response?.code?.startsWith("4") || last?.error?.includes("transient:"));
}

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The domain pattern of a provider: its own domains plus the customer domains seen so far. */
function providerPattern(key: string): string {
	const own = PROVIDERS.find((p) => p.key === key)?.pattern;
	const hosted = (domainsOfHost.get(key) ?? []).map(escapeRegex);
	if (!hosted.length) return own ?? "^$";
	return `^(${[own?.slice(1, -1), ...hosted].filter(Boolean).join("|")})$`;
}

/** The pace group an address belongs to: a large or hosting provider, or its own domain. */
function providerOf(email: string) {
	const domain = domainOf(email);
	const key = hostOfDomain.get(domain) ?? PROVIDERS.find((p) => new RegExp(p.pattern).test(domain))?.key;
	if (key) {
		const gapMs = PROVIDERS.find((p) => p.key === key)?.gapMs ?? HOSTED_GAP_MS;
		return { key, pattern: providerPattern(key), gapMs };
	}
	return { key: `domain:${domain}`, pattern: `^${escapeRegex(domain)}$`, gapMs: DOMAIN_GAP_MS };
}

/** Records which hosting provider runs a domain's mail servers, from its MX host names. */
function learnMailHost(domain: string, mxHosts: string[]) {
	const key = MAIL_HOSTS.find((h) => mxHosts.some((mx) => h.mx.test(mx)))?.key ?? null;
	const before = hostOfDomain.get(domain);
	hostOfDomain.set(domain, key);
	// A provider's own domains (gmail.com, aol.com…) already match its pattern.
	if (!key || before === key || PROVIDERS.some((p) => new RegExp(p.pattern).test(domain))) return;
	const domains = domainsOfHost.get(key) ?? [];
	domains.push(domain);
	if (domains.length > MAX_HOSTED_DOMAINS) domains.shift();
	domainsOfHost.set(key, domains);
	const p = pace.get(key);
	if (p) p.pattern = providerPattern(key);
}

/** Looks up a domain's mail servers once, so customer domains pace with their provider. */
async function lookupMailHost(domain: string) {
	if (hostOfDomain.has(domain)) return;
	try {
		const records = await Promise.race([
			dns.resolveMx(domain),
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error("MX lookup timed out")), MX_LOOKUP_MS)),
		]);
		learnMailHost(domain, records.map((r) => r.exchange));
	} catch {
		// The engine's answer will say where the mail servers are.
	}
}

/** True when a list check for this address must wait for its provider's pace. */
function isResting(email: string): boolean {
	return (pace.get(providerOf(email).key)?.nextAt ?? 0) > Date.now();
}

/** Domain patterns whose provider must not get another list check yet. */
function restingPatterns(): string[] {
	const now = Date.now();
	const out: string[] = [];
	for (const [key, p] of pace) {
		if (p.nextAt > now) out.push(p.pattern);
		else if (!p.backoff) pace.delete(key);
	}
	return out;
}

/** Records a check starting, for the overall and per-provider pace. */
function markStarted(email: string) {
	const now = Date.now();
	const provider = providerOf(email);
	const p = pace.get(provider.key) ?? { pattern: provider.pattern, nextAt: 0, backoff: 0 };
	p.nextAt = Math.max(p.nextAt, now + provider.gapMs);
	pace.set(provider.key, p);
	nextStartAt = now + MIN_GAP_MS;
}

/**
 * Slows a provider down after a refusal, and everything down when connections
 * time out at several providers (`timedOut`: this one's did).
 */
function adjustPace(email: string, outcome: Outcome, timedOut = false) {
	const provider = providerOf(email);
	const p = pace.get(provider.key) ?? { pattern: provider.pattern, nextAt: 0, backoff: 0 };
	// Any reply from a mail server shows our port 25 works.
	if (outcome !== "unreachable") {
		timedOutProviders.clear();
		timedOutTasks = [];
		lastAnswerAt = Date.now();
		setMailBlocked(null);
	}
	if (outcome === "ok") {
		p.backoff = 0;
		globalBackoff = 0;
	} else {
		p.backoff = Math.min(p.backoff ? p.backoff * 2 : BACKOFF_MIN_MS, BACKOFF_MAX_MS);
		p.nextAt = Math.max(p.nextAt, Date.now() + p.backoff);
		log(`slowing down ${provider.key} for ${p.backoff / 60_000} min (${outcome})`);
		if (timedOut) timedOutProviders.add(provider.key);
		if (timedOutProviders.size >= UNREACHABLE_PROVIDERS) {
			timedOutProviders.clear();
			globalBackoff = Math.min(globalBackoff ? globalBackoff * 2 : GLOBAL_BACKOFF_MIN_MS, GLOBAL_BACKOFF_MAX_MS);
			pause(globalBackoff, "mail servers can't be reached (port 25 may be throttled by the hosting provider)");
			setMailBlocked({ since: new Date().toISOString(), reason: "Connections to mail servers at several providers time out." });
		}
	}
	pace.set(provider.key, p);
}

/**
 * Records whether our outgoing port 25 looks blocked. The change reaches the app
 * at once, and admins hear about a new block (and its end) by email.
 */
function setMailBlocked(next: { since: string; reason: string } | null) {
	if (!next === !mailBlocked) return;
	const was = mailBlocked;
	mailBlocked = next;
	log(next ? `mail servers unreachable from here: ${next.reason}` : "mail servers reachable again");
	if (!ownsLock || stopping) return;
	void heartbeat();
	void alertAdmins(next, was).catch((err) => log("admin alert failed", (err as Error).message));
}

/** Emails admins when checking stops for a blocked port 25, and when it works again. */
async function alertAdmins(block: { since: string; reason: string } | null, ended: { since: string } | null) {
	const appUrl = process.env.BETTER_AUTH_URL?.replace(/\/$/, "");
	if (!appUrl) return;
	// A flapping connection sends one block email per period, and an end email only for that one.
	if (block) {
		if (Date.now() - blockAlertedAt < ALERT_EVERY_MS) return;
		blockAlertedAt = Date.now();
		blockAlertOpen = true;
	} else {
		if (!blockAlertOpen || !ended) return;
		blockAlertOpen = false;
	}
	const { rows } = await pool.query<{ email: string }>(
		`SELECT email FROM "user" WHERE role IN ('admin', 'super_admin') AND NOT coalesce(banned, false)`,
	);
	const minutes = ended ? Math.round((Date.now() - Date.parse(ended.since)) / 60_000) : 0;
	for (const { email } of rows) {
		await sendActionEmail(block ? {
			to: email,
			subject: "Checking is paused: mail servers can't be reached",
			intro: `${block.reason} This usually means the hosting provider blocks or throttles outgoing port 25. Waiting addresses stay queued and are not charged; checking resumes on its own once connections work.`,
			button: "Open the admin page",
			url: `${appUrl}/admin`,
			outro: "Ask the hosting provider to open outgoing port 25 for this server. You'll get one more email when checking works again.",
		} : {
			to: email,
			subject: "Checking works again",
			intro: `A mail server answered again after about ${minutes} min, so waiting addresses are being checked.`,
			button: "Open the admin page",
			url: `${appUrl}/admin`,
		});
	}
}

/** A blocked port 25 is not the address's fault: hand back the attempts the recent timeouts used. */
async function refundTimedOut() {
	const ids = timedOutTasks;
	timedOutTasks = [];
	if (!ids.length) return;
	await pool.query(
		`UPDATE task SET attempts = greatest(attempts - 1, 0), retry_at = NULL
		WHERE id = ANY($1::bigint[]) AND status = 'queued'`,
		[ids],
	);
}

/**
 * How long an idle pump waits: until the next deferred task is due or a resting
 * provider may continue, at most the idle poll.
 */
function idleWait(): number {
	const now = Date.now();
	retryDue = retryDue.filter((at) => at > now);
	const due = [...retryDue, ...[...pace.values()].map((p) => p.nextAt).filter((at) => at > now)];
	return due.length ? Math.min(IDLE_POLL_MS, Math.min(...due) - now + 1000) : IDLE_POLL_MS;
}

async function failOrRetry(task: Claimed, error: string) {
	if (task.attempts < MAX_ATTEMPTS) {
		// The engine failed, so refund the check; the attempt still counts toward the limit.
		await putBack(task, true);
		pause(10_000, `retry later (${task.attempts}/${MAX_ATTEMPTS}) ${task.email}: ${error}`);
		return;
	}
	// An engine failure never consumes a user's check, including the final attempt.
	await saveResult(task, "unknown", { input: task.email, is_reachable: "unknown", error }, true);
	log(`gave up on ${task.email}: ${error}`);
}

/**
 * Returns "running" tasks this process isn't working on to the queue and
 * refunds their checks. They are left behind when a database write fails after
 * a check, or by a crash. The one-minute grace avoids touching a task claimed
 * a moment ago that isn't in `inFlight` yet.
 */
async function requeueOrphans(graceSeconds: number) {
	if (!ownsLock) return 0;
	const recovered = await tx(async (c) => {
		// Keep the same job -> task lock order as cancellation, claims and saves.
		const jobs = await c.query<{ id: string }>(
			`SELECT j.id FROM job j WHERE EXISTS (
				SELECT 1 FROM task t WHERE t.job_id = j.id AND (
					(t.status = 'running' AND NOT (t.id = ANY($1::bigint[]))
						AND (t.started_at IS NULL OR t.started_at < now() - make_interval(secs => $2)))
					OR (t.status = 'queued' AND j.status = 'cancelled'))
			) ORDER BY j.id FOR UPDATE OF j SKIP LOCKED`, [[...inFlight], graceSeconds],
		);
		if (!jobs.rows.length) return 0;
		const { rows } = await c.query<{ n: number }>(
		`WITH o AS (
			SELECT t.id, t.user_id, (t.started_at AT TIME ZONE $2)::date AS day,
				t.status = 'running' AS was_running, j.status AS job_status
			FROM task t JOIN job j ON j.id = t.job_id
			WHERE j.id = ANY($4::uuid[]) AND (
				(t.status = 'running' AND NOT (t.id = ANY($1::bigint[]))
					AND (t.started_at IS NULL OR t.started_at < now() - make_interval(secs => $3)))
				OR (t.status = 'queued' AND j.status = 'cancelled'))
			FOR UPDATE OF t
		), back AS (
			UPDATE task t SET
				status = CASE WHEN o.job_status IN ('queued', 'running', 'paused') THEN 'queued' ELSE 'cancelled' END,
				started_at = NULL,
				finished_at = CASE WHEN o.job_status IN ('queued', 'running', 'paused') THEN NULL ELSE now() END
			FROM o WHERE t.id = o.id RETURNING t.id
		), refund AS (
			UPDATE daily_usage d SET used = greatest(d.used - g.n, 0)
			FROM (SELECT user_id, day, count(*)::int AS n FROM o WHERE was_running AND day IS NOT NULL GROUP BY 1, 2) g
			WHERE d.user_id = g.user_id AND d.day = g.day
		)
		SELECT count(*)::int AS n FROM back`,
		[[...inFlight], TIMEZONE, graceSeconds, jobs.rows.map(j => j.id)],
	);
		return rows[0]?.n ?? 0;
	});
	if (recovered) log(`recovered ${recovered} task(s); cancelled jobs remain stopped`);
	return recovered;
}

/** Fills free slots with work; schedules the next look when idle or paused. */
async function pump() {
	if (pumping || stopping || !ownsLock) return;
	pumping = true;
	if (idleTimer) clearTimeout(idleTimer);
	idleTimer = null;
	let next = IDLE_POLL_MS;
	try {
		while (!stopping && ownsLock && inFlight.size < CONCURRENCY) {
			const wait = Math.max(pausedUntil, engineRetryAt, nextStartAt) - Date.now();
			if (wait > 0) { next = wait; break; }
			if (engine?.ok !== true) {
				await checkEngineHealth();
				// Recheck health, shutdown and pause state before claiming anything.
				continue;
			}
			const task = await claim();
			if (!task) { next = idleWait(); break; }
			// A list address on a hosting provider's servers paces with that provider.
			if (task.priority === 0) await lookupMailHost(domainOf(task.email));
			// An in-flight request may have reported an outage while claim() waited on the database.
			if (stopping || !ownsLock || engineRetryAt > 0) {
				await putBack(task, false);
				continue;
			}
			// Its provider is resting; the claim query now skips this domain too.
			if (task.priority === 0 && isResting(task.email)) {
				await putBack(task, false);
				continue;
			}
			inFlight.add(task.id);
			markStarted(task.email);
			verify(task)
				.catch((err) => log("task error (left for the orphan sweep)", task.email, (err as Error).message))
				.finally(() => { inFlight.delete(task.id); void pump(); });
			next = 0;
		}
	} catch (err) {
		log("database error", (err as Error).message);
		next = 10_000;
	} finally {
		pumping = false;
	}
	if (!stopping && next > 0 && inFlight.size < CONCURRENCY) idleTimer = setTimeout(() => void pump(), next);
}

/** The public URL the web app should ping to wake us, if there is one. */
async function wakeUrl(): Promise<string | null> {
	if (process.env.DISPATCHER_PUBLIC_URL) return process.env.DISPATCHER_PUBLIC_URL;
	if (!TUNNEL_METRICS) return null;
	try {
		const r = await fetch(`${TUNNEL_METRICS.replace(/\/$/, "")}/quicktunnel`, { signal: AbortSignal.timeout(3000) });
		const { hostname } = (await r.json()) as { hostname?: string };
		return hostname ? `https://${hostname}` : null;
	} catch {
		return null;
	}
}

async function checkEngineHealth() {
	if (engineHealthCheck) return engineHealthCheck;
	const failureVersion = engineFailureVersion;
	engineHealthCheck = probeEngineHealth(failureVersion);
	try {
		await engineHealthCheck;
	} finally {
		engineHealthCheck = null;
	}
}

async function probeEngineHealth(failureVersion: number) {
	try {
		const r = await fetch(`${ENGINE_URL}/health`, { signal: AbortSignal.timeout(5000) });
		if (!r.ok) return setEngine(false, `health check answered ${r.status}`);
		const health = await r.json();
		if (health?.status !== "ok") return setEngine(false, "engine reported unhealthy");
		// /health is public; also ensure our secret can access the verification API.
		const auth = await fetch(`${ENGINE_URL}/v1/usage`, {
			headers: { "x-reacher-secret": ENGINE_SECRET },
			signal: AbortSignal.timeout(5000),
		});
		await auth.text();
		if (!auth.ok) return setEngine(false, `authenticated engine check answered ${auth.status}`);
		// A verification failure observed during the probe is newer evidence.
		if (failureVersion === engineFailureVersion) setEngine(true);
	} catch (err) {
		setEngine(false, `unreachable: ${(err as Error).message}`);
	}
}

/** Best effort: engines without the self-check answer 404 and report nothing. */
async function readSelfCheck() {
	try {
		const r = await fetch(`${ENGINE_URL}/v1/self_check`, {
			headers: { "x-reacher-secret": ENGINE_SECRET },
			signal: AbortSignal.timeout(5000),
		});
		if (!r.ok) return;
		const body = await r.json();
		if (!body || !Array.isArray(body.findings)) return;
		const before = selfCheck;
		selfCheck = {
			status: String(body.status),
			ip: typeof body.ip === "string" ? body.ip : null,
			checkedAt: new Date(Number(body.checked_at) * 1000).toISOString(),
			findings: body.findings.map((f: { name?: unknown; status?: unknown; detail?: unknown }) => ({
				name: String(f.name), status: String(f.status), detail: String(f.detail).slice(0, 500),
			})),
		};
		if (before?.status !== selfCheck.status && (selfCheck.status === "warn" || selfCheck.status === "fail")) {
			for (const f of selfCheck.findings.filter((f) => f.status === "warn" || f.status === "fail")) log(`sending setup ${f.status}: ${f.detail}`);
		}
		// A new report that can't open port 25, while no mail server has answered lately, stops checking
		// before any address uses up its tries. A mail server answering again ends it.
		const port25 = selfCheck.findings.find((f) => f.name === "port_25");
		if (port25?.status === "fail" && before?.checkedAt !== selfCheck.checkedAt && !mailBlocked
			&& Date.now() - lastAnswerAt > SELF_CHECK_TRUST_MS) {
			globalBackoff = globalBackoff || GLOBAL_BACKOFF_MIN_MS;
			pause(globalBackoff, "the engine's self-check can't open outgoing port 25");
			setMailBlocked({ since: new Date().toISOString(), reason: port25.detail });
		}
	} catch {
		// Kept from the last successful read.
	}
}

async function heartbeat() {
	if (!ownsLock || stopping) return;
	try {
		await pool.query(
			`INSERT INTO setting (key, value, updated_at) VALUES ('dispatcher', $1, now())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
			[{
				running: inFlight.size,
				pausedUntil: pausedUntil > Date.now() ? new Date(pausedUntil).toISOString() : null,
				wakeUrl: await wakeUrl(),
				heartbeatMs: HEARTBEAT_MS,
				engineOk: engine?.ok ?? null,
				engineError: engine?.ok ? null : (engine?.error ?? null),
				engineCheckedAt: engine?.at ?? null,
				selfCheck,
				mailBlocked,
			}],
		);
	} catch (err) {
		log("heartbeat failed", (err as Error).message);
	}
}

/** Periodic housekeeping, on the heartbeat schedule so an idle Neon database can sleep. */
async function tick() {
	if (!ownsLock || stopping) return;
	await checkEngineHealth();
	if (stopping) return;
	await requeueOrphans(60).catch((err) => log("orphan sweep failed", (err as Error).message));
	if (engine?.ok) await readSelfCheck();
	await finishReadyJobs().catch((err) => log("job repair failed", (err as Error).message));
	await sendFinishedEmails().catch((err) => log("finished-list emails failed", (err as Error).message));
	await sendWebhooks().catch((err) => log("webhooks failed", (err as Error).message));
	await heartbeat();
	void pump();
}

/**
 * Holds a session-level advisory lock for the life of the process so only one
 * dispatcher works on the queue. Needs a direct (not transaction-pooled)
 * database connection. If the connection drops the lock is lost, so exit and
 * let the service manager start us again.
 */
async function acquireSingleInstanceLock() {
	const lockClient = await pool.connect();
	lockClient.on("error", (err) => {
		ownsLock = false;
		log("lost the lock connection; exiting", err.message);
		process.exit(1);
	});
	while (!stopping) {
		const { rows } = await lockClient.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock($1) AS ok`, [LOCK_KEY]);
		if (rows[0].ok) {
			ownsLock = true;
			return lockClient;
		}
		log("another dispatcher is running against this database; waiting to take over");
		await new Promise((r) => setTimeout(r, 30_000));
	}
}

async function main() {
	await acquireSingleInstanceLock();
	if (stopping) return;

	// We hold the lock, so every "running" task is left over from before.
	await requeueOrphans(0);
	await finishReadyJobs();

	await checkEngineHealth();
	log(`engine ${ENGINE_URL}: ${engine?.ok ? "answering" : engine?.error}`);
	// The engine finishes its first self-check a few seconds after it starts.
	if (engine?.ok) setTimeout(() => void readSelfCheck().then(heartbeat), 30_000);
	log(`concurrency ${CONCURRENCY}, idle poll ${IDLE_POLL_MS}ms, heartbeat ${HEARTBEAT_MS}ms, day starts at midnight ${TIMEZONE}`);
	const hosting = MAIL_HOSTS.filter((h) => !PROVIDERS.some((p) => p.key === h.key)).map((h) => h.key);
	log(`pace: one check every ${MIN_GAP_MS / 1000}s at most; ${PROVIDERS.map((p) => `${p.key} every ${p.gapMs / 1000}s`).join(", ")}, ${hosting.join("/")} every ${HOSTED_GAP_MS / 1000}s, other domains every ${DOMAIN_GAP_MS / 1000}s`);

	createServer((req, res) => {
		if (req.method === "POST" && req.url === "/wake" && req.headers.authorization === `Bearer ${TOKEN}`) {
			void pump();
			res.writeHead(204).end();
		} else if (req.url === "/health") {
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ running: inFlight.size, pausedUntil, engine }));
		} else {
			res.writeHead(404).end();
		}
	}).listen(WAKE_PORT, () => log(`wake endpoint on :${WAKE_PORT}`));

	await heartbeat();
	setInterval(() => void tick(), HEARTBEAT_MS);
	startSheetSync({ pool, log, active: () => ownsLock && !stopping, timeZone: TIMEZONE });
	// A new quick tunnel takes a few seconds to get its address; report it as
	// soon as it exists rather than at the next (possibly distant) heartbeat.
	if (TUNNEL_METRICS && !(await wakeUrl())) {
		const started = Date.now();
		const retry = setInterval(async () => {
			if ((await wakeUrl()) || Date.now() - started > 5 * 60_000) {
				clearInterval(retry);
				await heartbeat();
			}
		}, 10_000);
	}
	void pump();
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
	process.on(sig, async () => {
		if (stopping) return;
		stopping = true;
		if (idleTimer) clearTimeout(idleTimer);
		// A standby must never touch the active dispatcher's tasks.
		if (!ownsLock) return process.exit(0);
		log(`stopping; waiting for ${inFlight.size} task(s)`);
		const until = Date.now() + 60_000;
		while (inFlight.size > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
		// Leave active checks alone. If the grace period expires, the next lock
		// owner recovers them after this process exits and releases the lock.
		await requeueOrphans(0).catch(() => {});
		await finishReadyJobs().catch(() => {});
		process.exit(0);
	});
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
