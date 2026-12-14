import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { type JobKind, type JobSheet, job, setting, task } from "@/db/app-schema";
import { user } from "@/db/auth-schema";
import { isAdmin } from "@/lib/roles";
import { lockAdministration, requireManagedAccount } from "@/lib/admin-store";
import { domainsWithoutMail } from "@/lib/mail-domain";
import { type PrecheckKind, cleanEmail, precheck, suspectedTypoDomains } from "@/lib/precheck";

export const MAX_JOB_SIZE = 10_000;
const TIMEZONE = process.env.APP_TIMEZONE || "UTC";
// Serialize all operations that add pending work, across web processes.
const QUEUE_LOCK_KEY = 7_421_190_002;
const MAX_PENDING_PER_USER = queueLimit("MAX_PENDING_PER_USER", 10_000);
const MAX_PENDING_GLOBAL = queueLimit("MAX_PENDING_GLOBAL", 100_000);
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function queueLimit(name: string, fallback: number) {
	const value = Number(process.env[name] ?? fallback);
	if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
	return value;
}

async function lockQueue(tx: Transaction) {
	await tx.execute(sql`SELECT pg_advisory_xact_lock(${QUEUE_LOCK_KEY})`);
}

/** Call while holding the queue lock, before inserting or requeuing tasks. */
async function checkQueueCapacity(tx: Transaction, userId: string, additional: number) {
	if (!additional) return;
	const [pending] = await tx.select({
		total: sql<number>`count(*)::int`,
		user: sql<number>`count(*) FILTER (WHERE ${task.userId} = ${userId})::int`,
	}).from(task).where(inArray(task.status, ["queued", "running"]));
	if (pending.user + additional > MAX_PENDING_PER_USER) {
		throw new JobError(`You have ${pending.user.toLocaleString()} pending checks. Adding ${additional.toLocaleString()} would exceed your limit of ${MAX_PENDING_PER_USER.toLocaleString()}. Wait for checks to finish or cancel a waiting list.`, 429);
	}
	if (pending.total + additional > MAX_PENDING_GLOBAL) {
		throw new JobError("The verification queue is full. Please try again after some checks finish.", 429);
	}
}

export type NewContact = { email: string; contact?: Record<string, string>; row?: number };

/**
 * Creates a job and its tasks. Duplicate rows are retained but never queued;
 * pre-check problems of the kinds in `skipKinds` are stored as skipped so they
 * never use a check.
 */
export async function createJob(opts: {
	userId: string;
	kind: JobKind;
	name: string;
	columns?: string[];
	contacts: NewContact[];
	skipKinds?: PrecheckKind[];
	priority?: number;
	/** The Google Sheet to write results back to; each contact's `row` is kept for it. */
	sheet?: JobSheet;
	/** Email the owner when the job finishes. */
	notifyEmail?: boolean;
	/** Copy this user's safe, risky or invalid results from the last N days instead of checking again. */
	reuseDays?: number;
}) {
	const skip = new Set(opts.skipKinds ?? []);
	// A suspected typo is skipped only when its domain can't receive email.
	const noMail = skip.has("typo")
		? await domainsWithoutMail(suspectedTypoDomains(opts.contacts.map((c) => cleanEmail(c.email ?? ""))))
		: new Set<string>();
	const seen = new Set<string>();
	const rows: (typeof task.$inferInsert)[] = [];
	for (const c of opts.contacts) {
		const email = cleanEmail(c.email ?? "");
		const key = email.toLowerCase();
		if (!email) continue;
		const duplicate = seen.has(key);
		seen.add(key);
		const flag = precheck(email, (domain) => noMail.has(domain));
		const skipped = flag ? skip.has(flag.kind) || flag.kind === "format" : false;
		rows.push({
			jobId: "", // filled below
			userId: opts.userId,
			idx: rows.length,
			email,
			contact: sanitizeContact(c.contact, opts.columns ?? []),
			sourceRow: opts.sheet ? c.row ?? null : null,
			priority: opts.priority ?? 0,
			status: duplicate ? "duplicate" : skipped ? "skipped" : "queued",
			skipReason: duplicate ? "Duplicate email in this list. Only the first occurrence is checked. No check used." : skipped ? flag!.reason : null,
			result: !duplicate && skipped ? { skipped: { kind: flag!.kind, fix: flag!.fix ?? null } } : null,
			finishedAt: duplicate || skipped ? new Date() : null,
		});
	}
	if (!rows.length) throw new JobError("No email addresses found.");
	if (rows.length > MAX_JOB_SIZE) throw new JobError(`Too many addresses: ${rows.length}. The limit is ${MAX_JOB_SIZE.toLocaleString()} per list.`);

	if (opts.reuseDays && opts.reuseDays > 0) {
		const earlier = await earlierResults(opts.userId, rows.filter((r) => r.status === "queued").map((r) => r.email), opts.reuseDays);
		for (const r of rows) {
			const e = r.status === "queued" ? earlier.get(r.email.toLowerCase()) : undefined;
			if (!e) continue;
			Object.assign(r, { status: "done", reachable: e.reachable, result: e.result, reusedFrom: e.checkedAt, finishedAt: new Date() });
		}
	}

	const queued = rows.filter((r) => r.status === "queued").length;
	const allSkipped = queued === 0;
	const created = await db.transaction(async (tx) => {
		if (queued) {
			await lockQueue(tx);
			await checkQueueCapacity(tx, opts.userId, queued);
		}
		const [j] = await tx
			.insert(job)
			.values({
				userId: opts.userId,
				kind: opts.kind,
				name: opts.name.slice(0, 200),
				columns: opts.columns ?? [],
				total: rows.length,
				sheet: opts.sheet ?? null,
				notifyEmail: opts.notifyEmail ?? false,
				status: allSkipped ? "done" : "queued",
				finishedAt: allSkipped ? new Date() : null,
			})
			.returning();
		for (let i = 0; i < rows.length; i += 1000) {
			await tx.insert(task).values(rows.slice(i, i + 1000).map((r) => ({ ...r, jobId: j.id })));
		}
		return j;
	});
	if (!allSkipped) void wakeDispatcher();
	return { job: created, queued,
		skipped: rows.filter((r) => r.status === "skipped").length,
		duplicates: rows.filter((r) => r.status === "duplicate").length,
		reused: rows.filter((r) => r.reusedFrom).length,
	};
}

/** Results that can stand in for a new check; "unknown" is always checked again. */
const REUSABLE = ["safe", "risky", "invalid"] as const;

/**
 * The user's latest reusable result for each address, checked within `days`.
 * A copied result keeps its original check time, so it never stays fresh by
 * being copied again.
 */
async function earlierResults(userId: string, emails: string[], days: number) {
	const found = new Map<string, { reachable: (typeof REUSABLE)[number]; result: unknown; checkedAt: Date }>();
	const keys = [...new Set(emails.map((e) => e.toLowerCase()))];
	const key = sql<string>`lower(${task.email})`;
	const checkedAt = sql<Date>`coalesce(${task.reusedFrom}, ${task.finishedAt})`.mapWith(task.finishedAt);
	for (let i = 0; i < keys.length; i += 1000) {
		const rows = await db
			.selectDistinctOn([key], { key, reachable: task.reachable, result: task.result, checkedAt })
			.from(task)
			.where(and(
				eq(task.userId, userId),
				eq(task.status, "done"),
				inArray(task.reachable, [...REUSABLE]),
				inArray(key, keys.slice(i, i + 1000)),
				sql`coalesce(${task.reusedFrom}, ${task.finishedAt}) > now() - make_interval(days => ${Math.floor(days)})`,
			))
			.orderBy(key, sql`coalesce(${task.reusedFrom}, ${task.finishedAt}) DESC`);
		for (const r of rows) found.set(r.key, { reachable: r.reachable as (typeof REUSABLE)[number], result: r.result, checkedAt: r.checkedAt });
	}
	return found;
}

/** Stop queued work atomically. Already running checks may finish, but cannot retry. */
export async function cancelJob(jobId: string, actorId: string) {
	return db.transaction(async (tx) => {
		await lockAdministration(tx);
		const [owner] = await tx.select({ id: job.userId }).from(job).where(eq(job.id, jobId));
		if (!owner) throw new JobError("Job not found.", 404);
		await requireManagedAccount(tx, actorId, owner.id, true);
		const [current] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
		if (!current) throw new JobError("Job not found.", 404);
		if (current.status === "done") throw new JobError("This job has already finished.", 409);
		const cancelled = await tx.update(task).set({ status: "cancelled", finishedAt: new Date() })
			.where(and(eq(task.jobId, jobId), eq(task.status, "queued"))).returning({ id: task.id });
		await tx.update(job).set({ status: "cancelled", finishedAt: new Date() })
			.where(and(eq(job.id, jobId), inArray(job.status, ["queued", "running", "paused"])));
		return cancelled.length;
	});
}

/** Pausing only changes the job: completed rows and queued retries stay intact. */
export async function setJobPaused(jobId: string, actorId: string, paused: boolean) {
	const status = await db.transaction(async (tx) => {
		await lockAdministration(tx);
		const [owner] = await tx.select({ id: job.userId }).from(job).where(eq(job.id, jobId));
		if (!owner) throw new JobError("Job not found.", 404);
		await requireManagedAccount(tx, actorId, owner.id, true);
		// Same job-before-task lock order as the dispatcher and Stop.
		const [current] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
		if (!current) throw new JobError("Job not found.", 404);
		if (current.status === "cancelled" || current.status === "done") {
			throw new JobError("This job has already stopped or finished. Start a new verification.", 409);
		}
		if (paused && current.status === "paused") return current.status;
		if (!paused && current.status !== "paused") return current.status;
		const next = paused ? "paused" : "queued";
		await tx.update(job).set({ status: next, finishedAt: null }).where(eq(job.id, jobId));
		return next;
	});
	if (!paused) void wakeDispatcher();
	return status;
}

/** Results a finished job can check again: a verdict, or "failed" for checks the engine couldn't run. */
export const RECHECKABLE = ["unknown", "risky", "invalid", "safe", "failed"] as const;
export type Recheckable = (typeof RECHECKABLE)[number];

/**
 * Queues a finished job's addresses with the chosen results again (unknown by
 * default). Explicit rechecks share the same pending-work budget as new submissions.
 */
export async function recheckJob(jobId: string, actorId: string, results: readonly Recheckable[] = ["unknown"]) {
	const chosen = RECHECKABLE.filter((r) => results.includes(r));
	if (!chosen.length) throw new JobError("Choose which results to check again.");
	const verdicts = chosen.filter((r) => r !== "failed");
	const requeued = await db.transaction(async (tx) => {
		await lockAdministration(tx);
		const [owner] = await tx.select({ id: job.userId }).from(job).where(eq(job.id, jobId));
		if (!owner) throw new JobError("Job not found.", 404);
		await requireManagedAccount(tx, actorId, owner.id, true);
		await lockQueue(tx);
		const [current] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
		if (!current) throw new JobError("Job not found.", 404);
		if (current.status === "cancelled") throw new JobError("This job was stopped. Start a new job to check these addresses again.", 409);
		if (current.status !== "done") throw new JobError("Wait for this job to finish before rechecking.", 409);
		const eligible = and(eq(task.jobId, jobId), or(
			verdicts.length ? and(eq(task.status, "done"), inArray(task.reachable, verdicts)) : undefined,
			chosen.includes("failed") ? eq(task.status, "failed") : undefined,
		));
		const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(task).where(eligible);
		await checkQueueCapacity(tx, current.userId, row.n);
		if (!row.n) return 0;
		const again = await tx.update(task)
			.set({ status: "queued", reachable: null, result: null, startedAt: null, finishedAt: null, attempts: 0, retryAt: null, reusedFrom: null })
			.where(eligible).returning({ id: task.id });
		// The re-check's finish gets its own webhook delivery, with fresh retries.
		await tx.update(job).set({ status: "queued", finishedAt: null, webhookAttempts: 0, webhookRetryAt: null }).where(eq(job.id, jobId));
		return again.length;
	});
	if (requeued) void wakeDispatcher();
	return requeued;
}

/**
 * Turns a read-only share link on (returning its token; the same one while it
 * stays on) or off. Only the owner can, even as an admin.
 */
export async function setJobShare(jobId: string, userId: string, on: boolean) {
	if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw new JobError("Job not found.", 404);
	const [row] = await db.update(job)
		.set({ shareToken: on ? sql`coalesce(${job.shareToken}, ${randomBytes(24).toString("base64url")})` : null })
		.where(and(eq(job.id, jobId), eq(job.userId, userId)))
		.returning({ token: job.shareToken });
	if (!row) throw new JobError("Only the owner can share this list.", 404);
	return row.token;
}

/** The job behind a share link, or null when the link is wrong or was turned off. */
export async function findSharedJob(token: string) {
	if (!/^[\w-]{32}$/.test(token)) return null;
	const [j] = await db.select().from(job).where(eq(job.shareToken, token));
	return j ?? null;
}

/** Renames one of the user's own jobs. */
export async function renameJob(jobId: string, userId: string, name: string) {
	const clean = name.trim().slice(0, 200);
	if (!clean) throw new JobError("Enter a name.");
	if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw new JobError("Job not found.", 404);
	const [row] = await db.update(job).set({ name: clean })
		.where(and(eq(job.id, jobId), eq(job.userId, userId))).returning({ name: job.name });
	if (!row) throw new JobError("Job not found.", 404);
	return row.name;
}

/**
 * Deletes some of the user's own jobs with their results. Jobs with work still
 * queued, paused or running are refused so the dispatcher never writes to a
 * deleted task; stop them first.
 */
export async function deleteJobs(jobIds: string[], userId: string) {
	const ids = [...new Set(jobIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
	if (!ids.length) throw new JobError("Choose what to delete.");
	return db.transaction(async (tx) => {
		// Same job-before-task lock order as the dispatcher and Stop.
		const mine = await tx.select({ id: job.id, status: job.status }).from(job)
			.where(and(inArray(job.id, ids), eq(job.userId, userId))).for("update");
		if (!mine.length) throw new JobError("Job not found.", 404);
		const [busy] = await tx.select({ n: sql<number>`count(*)::int` }).from(task)
			.where(and(inArray(task.jobId, mine.map((j) => j.id)), inArray(task.status, ["queued", "running"])));
		if (mine.some((j) => j.status === "queued" || j.status === "running" || j.status === "paused") || busy.n) {
			throw new JobError(mine.length === 1
				? "This list is still being checked. Stop it first, then delete it."
				: "Some of these lists are still being checked. Stop them first, then delete them.", 409);
		}
		const gone = await tx.delete(job).where(inArray(job.id, mine.map((j) => j.id))).returning({ id: job.id });
		return gone.length;
	});
}

function sanitizeContact(contact: Record<string, string> | undefined, columns: string[]) {
	const out: Record<string, string> = {};
	for (const col of columns.slice(0, 30)) out[col] = String(contact?.[col] ?? "").slice(0, 500);
	return out;
}

/** The engine's report on its sending setup, relayed by the dispatcher. */
export type SelfCheck = {
	status: "ok" | "skipped" | "warn" | "fail";
	ip: string | null;
	checkedAt: string;
	findings: { name: string; status: "ok" | "skipped" | "warn" | "fail"; detail: string }[];
};

/** Set while the checker can't reach mail servers at all (usually a blocked outgoing port 25). */
export type MailBlocked = { since: string; reason: string };

export class JobError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

/** Checks charged today (in APP_TIMEZONE, from daily_usage) against the user's daily cap. */
export async function getUsage(userId: string) {
	const [row] = await db
		.select({
			used: sql<number>`coalesce((SELECT d.used FROM daily_usage d WHERE d.user_id = ${userId}
				AND d.day = (now() AT TIME ZONE ${TIMEZONE})::date), 0)::int`,
			cap: user.dailyCap,
			waiting: sql<number>`(SELECT count(*)::int FROM task s WHERE s.user_id = ${userId} AND s.status = 'queued')`,
			resetsAt: sql<string>`((date_trunc('day', now() AT TIME ZONE ${TIMEZONE}) + interval '1 day') AT TIME ZONE ${TIMEZONE})`,
		})
		.from(user)
		.where(eq(user.id, userId));
	return row ?? { used: 0, cap: 0, waiting: 0, resetsAt: null };
}

/**
 * Whether checks can run: the dispatcher checked in recently (two missed
 * heartbeats means it's gone) and, as of its last report, the engine answered.
 */
export async function getDispatcherStatus() {
	const [row] = await db.select().from(setting).where(eq(setting.key, "dispatcher"));
	const value = (row?.value ?? {}) as {
		pausedUntil?: string | null;
		wakeUrl?: string | null;
		heartbeatMs?: number;
		engineOk?: boolean | null;
		engineError?: string | null;
		engineCheckedAt?: string | null;
		selfCheck?: SelfCheck | null;
		mailBlocked?: MailBlocked | null;
	};
	const lastSeen = row?.updatedAt ?? null;
	const allowed = 2 * (value.heartbeatMs ?? 60_000) + 60_000;
	const dispatcherOnline = !!lastSeen && Date.now() - lastSeen.getTime() < allowed;
	const engineCheckedAt = Date.parse(value.engineCheckedAt ?? "");
	const engineOk = value.engineOk === true && Number.isFinite(engineCheckedAt)
		&& Date.now() - engineCheckedAt < allowed;
	return {
		online: dispatcherOnline && engineOk,
		dispatcherOnline,
		engineOk,
		engineError: value.engineError ?? null,
		lastSeen,
		pausedUntil: value.pausedUntil ?? null,
		wakeUrl: value.wakeUrl ?? null,
		selfCheck: value.selfCheck ?? null,
		// Only a running dispatcher's report is current.
		mailBlocked: dispatcherOnline ? value.mailBlocked ?? null : null,
	};
}

/** Best effort: asks the dispatcher to look for work now instead of at its next poll. */
export async function wakeDispatcher() {
	try {
		const url = process.env.DISPATCHER_WAKE_URL || (await getDispatcherStatus()).wakeUrl;
		if (!url) return;
		await fetch(`${url.replace(/\/$/, "")}/wake`, {
			method: "POST",
			headers: { authorization: `Bearer ${process.env.DISPATCHER_TOKEN}` },
			signal: AbortSignal.timeout(1500),
		});
	} catch {
		// The dispatcher will find the work at its next poll.
	}
}

/** The job if it belongs to this user (admins may open any job). */
export async function findJob(jobId: string, viewer: { id: string; role?: string | null }) {
	if (!/^[0-9a-f-]{36}$/i.test(jobId)) return null;
	const [j] = await db
		.select()
		.from(job)
		.where(isAdmin(viewer.role) ? eq(job.id, jobId) : and(eq(job.id, jobId), eq(job.userId, viewer.id)));
	return j ?? null;
}

/** Counts per row status for one job. */
export async function jobCounts(jobId: string) {
	const rows = await db
		.select({
			status: sql<string>`CASE WHEN ${task.status} = 'done' THEN coalesce(${task.reachable}, 'unknown') ELSE ${task.status} END`,
			n: sql<number>`count(*)::int`,
		})
		.from(task)
		.where(eq(task.jobId, jobId))
		.groupBy(sql`1`);
	return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Record<string, number>;
}

/**
 * Addresses waiting because their mail server asked us to try again later,
 * and when the first of them is due.
 */
export async function jobRetrying(jobId: string) {
	const [r] = await db
		.select({
			n: sql<number>`count(*)::int`,
			next: sql<string | null>`min(${task.retryAt})`,
		})
		.from(task)
		.where(and(eq(task.jobId, jobId), eq(task.status, "queued"), sql`${task.retryAt} > now()`));
	return { n: r?.n ?? 0, next: r?.next ? new Date(r.next).toISOString() : null };
}

/** How many of this job's results were copied from earlier checks. */
export async function jobReused(jobId: string) {
	const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(task)
		.where(and(eq(task.jobId, jobId), sql`${task.reusedFrom} IS NOT NULL`));
	return r.n;
}

/**
 * How many of this job's checks finished per minute over the last 15 minutes,
 * or null until a few have, to estimate the time left. The pace is shared with
 * other users' lists and providers' limits, so it is measured, not computed.
 */
export async function jobPace(jobId: string) {
	const [r] = await db
		.select({
			n: sql<number>`count(*)::int`,
			minutes: sql<number>`extract(epoch FROM now() - min(${task.startedAt}))::float / 60`,
		})
		.from(task)
		.where(and(
			eq(task.jobId, jobId),
			inArray(task.status, ["done", "failed"]),
			sql`${task.finishedAt} > now() - interval '15 minutes'`,
			sql`${task.startedAt} > now() - interval '15 minutes'`,
		));
	if (!r || r.n < 3 || !r.minutes) return null;
	return r.n / Math.max(r.minutes, 1);
}
