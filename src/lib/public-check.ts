import "server-only";
import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { job, publicCheckUsage } from "@/db/app-schema";
import { user } from "@/db/auth-schema";
import { authIpOptions } from "@/lib/auth-ip";
import { JobError, createJob, getUsage } from "@/lib/jobs";

/**
 * Checks from the public home page run as this system account. It has no
 * password or sign-in method, so nobody can log in as it. Its daily limit
 * (admin-adjustable on the Users page) caps the page's checks for everyone;
 * suspending it turns the page's checker off.
 */
export const PUBLIC_USER_ID = "public-check";
const PER_IP = positive("PUBLIC_CHECKS_PER_IP", 3);
const PER_DAY = positive("PUBLIC_CHECKS_PER_DAY", 300);
const TIMEZONE = process.env.APP_TIMEZONE || "UTC";
/** Results from the page are deleted after this many days. */
const KEEP_DAYS = 7;

function positive(name: string, fallback: number) {
	const n = Number(process.env[name] ?? fallback);
	return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export class PublicCheckError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

/** The visitor's IP, from the same proxy-set header the login system trusts. */
export function visitorIp(req: Request) {
	const [header] = authIpOptions().ipAddressHeaders;
	const value = req.headers.get(header)?.split(",")[0]?.trim();
	return value || (process.env.NODE_ENV === "production" ? null : "local");
}

async function ensurePublicUser() {
	await db.insert(user).values({
		id: PUBLIC_USER_ID,
		name: "Public home-page checks (system)",
		email: "public-check@system.invalid",
		emailVerified: true,
		role: "user",
		dailyCap: PER_DAY,
	}).onConflictDoNothing({ target: user.id });
	const [row] = await db.select({ banned: user.banned }).from(user).where(eq(user.id, PUBLIC_USER_ID));
	return row;
}

/** Starts a free check of one address for an anonymous visitor; returns its job id. */
export async function startPublicCheck(email: string, ip: string) {
	const account = await ensurePublicUser();
	if (account?.banned) throw new PublicCheckError("Free checks on this page are paused. Sign up to keep checking.", 503);
	const usage = await getUsage(PUBLIC_USER_ID);
	if (usage.used >= usage.cap) {
		throw new PublicCheckError("Today's free checks on this page are used up. Sign up free for 2,000 checks a day.", 429);
	}
	const ipHash = createHash("sha256").update(`${process.env.BETTER_AUTH_SECRET ?? ""}:${ip}`).digest("hex");
	const day = sql`(now() AT TIME ZONE ${TIMEZONE})::date`;
	// Counted before the check starts, atomically, so parallel requests can't exceed the limit.
	const counted = await db.insert(publicCheckUsage).values({ ipHash, day, used: 1 })
		.onConflictDoUpdate({
			target: [publicCheckUsage.ipHash, publicCheckUsage.day],
			set: { used: sql`${publicCheckUsage.used} + 1` },
			setWhere: lt(publicCheckUsage.used, PER_IP),
		})
		.returning({ used: publicCheckUsage.used });
	if (!counted.length) {
		throw new PublicCheckError(`You've used today's ${PER_IP} free checks here. Sign up free to check up to 2,000 addresses a day.`, 429);
	}
	try {
		const created = await createJob({
			userId: PUBLIC_USER_ID,
			kind: "single",
			name: email,
			contacts: [{ email }],
			skipKinds: ["format", "typo", "disposable"],
			priority: 10,
		});
		return created.job.id;
	} catch (err) {
		// Not checked: give the visitor's check back.
		await db.update(publicCheckUsage).set({ used: sql`greatest(${publicCheckUsage.used} - 1, 0)` })
			.where(and(eq(publicCheckUsage.ipHash, ipHash), eq(publicCheckUsage.day, day)));
		if (err instanceof JobError) throw new PublicCheckError(err.message, err.status);
		throw err;
	} finally {
		// Old results go; once in a while is enough.
		if (Math.random() < 0.05) {
			await db.delete(job).where(and(eq(job.userId, PUBLIC_USER_ID), lt(job.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`)));
			await db.delete(publicCheckUsage).where(lt(publicCheckUsage.day, sql`(now() AT TIME ZONE ${TIMEZONE})::date - 2`));
		}
	}
}

export const PUBLIC_LIMITS = { perIp: PER_IP, keepDays: KEEP_DAYS };
