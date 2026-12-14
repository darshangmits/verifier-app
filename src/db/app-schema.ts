import { sql } from "drizzle-orm";
import {
	bigserial,
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export type JobKind = "single" | "bulk" | "api" | "sheets";
export type JobStatus = "queued" | "running" | "paused" | "done" | "cancelled";
export type TaskStatus = "queued" | "running" | "done" | "skipped" | "duplicate" | "failed" | "cancelled";
export type Reachable = "safe" | "risky" | "invalid" | "unknown";

/**
 * The Google Sheet a job was imported from; the dispatcher writes results back
 * to it. Row and column numbers are 0-based positions in the tab.
 */
export type JobSheet = {
	spreadsheetId: string;
	sheetId: number;
	title: string;
	tab: string;
	emailColumn: number;
	headerRow: number | null;
	/** Columns in use at import; results go to the first free one after them. */
	width: number;
	/** Set by the dispatcher once it has placed the result columns. */
	resultColumn?: number | null;
	missing?: number;
	error?: string | null;
	errorAt?: string | null;
};

/** Updated only by the user-table trigger; protects the last active Super Admin. */
export const adminGuard = pgTable("admin_guard", {
	id: integer("id").primaryKey().default(1),
	activeCount: integer("active_count").notNull().default(0),
	initialized: boolean("initialized").notNull().default(false),
}, t => [
	check("admin_guard_singleton", sql`${t.id} = 1`),
	check("admin_guard_active_required", sql`${t.activeCount} >= 0 AND (NOT ${t.initialized} OR ${t.activeCount} > 0)`),
]);

/** One verification request: a single check, an uploaded list, an API call… */
export const job = pgTable(
	"job",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		kind: text("kind").$type<JobKind>().notNull(),
		name: text("name").notNull(),
		status: text("status").$type<JobStatus>().notNull().default("queued"),
		/** Extra CSV columns kept with each contact, in upload order. */
		columns: jsonb("columns").$type<string[]>().notNull().default([]),
		total: integer("total").notNull(),
		sheet: jsonb("sheet").$type<JobSheet>(),
		/** Rows changed after this time haven't been written to the sheet yet. */
		sheetSyncedAt: timestamp("sheet_synced_at", { withTimezone: true }),
		/** Email the owner when the job finishes (sent by the dispatcher). */
		notifyEmail: boolean("notify_email").notNull().default(false),
		/** When that email was sent; older than finishedAt after a re-check finishes. */
		notifiedAt: timestamp("notified_at", { withTimezone: true }),
		/** Webhook delivery for the latest finish: done when sent after finishedAt. */
		webhookSentAt: timestamp("webhook_sent_at", { withTimezone: true }),
		webhookAttempts: smallint("webhook_attempts").notNull().default(0),
		/** Don't retry the webhook before this time. */
		webhookRetryAt: timestamp("webhook_retry_at", { withTimezone: true }),
		/** Anyone with /share/<token> can view the results, read-only. Null when not shared. */
		shareToken: text("share_token"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(t) => [
		index("job_user_created_idx").on(t.userId, t.createdAt),
		index("job_sheet_idx").on(t.createdAt).where(sql`sheet IS NOT NULL`),
		uniqueIndex("job_share_token_idx").on(t.shareToken),
	],
);

/** One address inside a job. The dispatcher on the PC works through these. */
export const task = pgTable(
	"task",
	{
		id: bigserial("id", { mode: "number" }).primaryKey(),
		jobId: uuid("job_id")
			.notNull()
			.references(() => job.id, { onDelete: "cascade" }),
		userId: text("user_id").notNull(),
		idx: integer("idx").notNull(),
		email: text("email").notNull(),
		contact: jsonb("contact").$type<Record<string, string>>().notNull().default({}),
		/** 0-based row in the Google Sheet this address came from. */
		sourceRow: integer("source_row"),
		/** Higher runs first: single checks and API calls jump ahead of lists. */
		priority: smallint("priority").notNull().default(0),
		status: text("status").$type<TaskStatus>().notNull().default("queued"),
		reachable: text("reachable").$type<Reachable>(),
		/** Why the task was skipped before checking (typo, disposable…). */
		skipReason: text("skip_reason"),
		result: jsonb("result"),
		attempts: smallint("attempts").notNull().default(0),
		/** Queued, but not before this time: the mail server said "try again later". */
		retryAt: timestamp("retry_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		/** Updated by a database trigger, including retries and recovery. */
		updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		/** Set when the result was copied from an earlier check: when that check ran. No check was used. */
		reusedFrom: timestamp("reused_from", { withTimezone: true }),
	},
	(t) => [
		index("task_queue_idx")
			.on(t.priority, t.userId, t.id)
			.where(sql`status = 'queued'`),
		index("task_job_idx").on(t.jobId, t.idx),
		index("task_job_updated_idx").on(t.jobId, t.updatedAt),
		index("task_user_started_idx").on(t.userId, t.startedAt),
		index("task_pending_user_idx").on(t.userId).where(sql`status IN ('queued', 'running')`),
		// The admin page's breakdown of recent unknown results.
		// Finding a user's earlier results for the same address.
		index("task_user_email_idx").on(t.userId, sql`lower(${t.email})`).where(sql`status = 'done'`),
		index("task_unknown_finished_idx").on(t.finishedAt).where(sql`status = 'done' AND reachable = 'unknown'`),
	],
);

/**
 * Checks charged to each user per day (APP_TIMEZONE). The dispatcher adds one
 * when it claims a task and takes it back if the engine didn't do the check
 * (throttled, unreachable). Kept separate from task timestamps so re-checks and
 * retries are counted on the day they happen.
 */
export const dailyUsage = pgTable(
	"daily_usage",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		day: date("day").notNull(),
		used: integer("used").notNull().default(0),
	},
	(t) => [primaryKey({ columns: [t.userId, t.day] }), index("daily_usage_day_idx").on(t.day)],
);

/**
 * A user's Google connection for importing sheets and writing results back.
 * Separate from Google sign-in: it needs offline access to the drive.file scope.
 */
export const googleConnection = pgTable("google_connection", {
	userId: text("user_id")
		.primaryKey()
		.references(() => user.id, { onDelete: "cascade" }),
	googleEmail: text("google_email"),
	/** Encrypted with src/lib/secret-box.ts. */
	refreshToken: text("refresh_token").notNull(),
	scope: text("scope").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Small key/value store shared by the app and the dispatcher (heartbeat, wake URL…). */
export const setting = pgTable("setting", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Platform activity for the admin log and user history. */
export const activity = pgTable(
	"activity",
	{
		id: bigserial("id", { mode: "number" }).primaryKey(),
		userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
		type: text("type").notNull(),
		status: text("status").notNull().default("ok"),
		meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [index("activity_created_idx").on(t.createdAt), index("activity_user_idx").on(t.userId, t.createdAt)],
);

/**
 * What happened when a user sent to an address: it bounced, or was delivered.
 * Compared with the verdict we gave, it measures how accurate checks are.
 * One report per user and address; a new report replaces the old one.
 */
export const deliveryReport = pgTable(
	"delivery_report",
	{
		id: bigserial("id", { mode: "number" }).primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		/** Lowercased. */
		email: text("email").notNull(),
		outcome: text("outcome").$type<"bounced" | "delivered">().notNull(),
		/** Our latest verdict for the address when it was reported; null if this user never checked it. */
		verdict: text("verdict").$type<Reachable>(),
		checkedAt: timestamp("checked_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [uniqueIndex("delivery_report_user_email_idx").on(t.userId, t.email), index("delivery_report_created_idx").on(t.createdAt)],
);

/**
 * A key for the API, used instead of a login session: `Authorization: Bearer ev_…`.
 * Only a SHA-256 hash is kept; the key itself is shown once, when it's created.
 */
export const apiKey = pgTable(
	"api_key",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		/** The first characters of the key, so it can be recognised in lists. */
		prefix: text("prefix").notNull(),
		hash: text("hash").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(t) => [uniqueIndex("api_key_hash_idx").on(t.hash), index("api_key_user_idx").on(t.userId, t.createdAt)],
);

/** Where to POST when one of the user's lists finishes, and how the last delivery went. */
export const webhook = pgTable("webhook", {
	userId: text("user_id")
		.primaryKey()
		.references(() => user.id, { onDelete: "cascade" }),
	url: text("url").notNull(),
	/** Signing secret, sealed with src/lib/secret-box.ts. */
	secret: text("secret").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
	/** HTTP status of the last delivery, or null when it never got an answer. */
	lastStatus: integer("last_status"),
	lastError: text("last_error"),
});

/** Free checks from the public home page, per visitor IP (hashed) and day. */
export const publicCheckUsage = pgTable(
	"public_check_usage",
	{
		ipHash: text("ip_hash").notNull(),
		day: date("day").notNull(),
		used: integer("used").notNull().default(0),
	},
	(t) => [primaryKey({ columns: [t.ipHash, t.day] })],
);
