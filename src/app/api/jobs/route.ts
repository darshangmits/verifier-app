import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { job } from "@/db/app-schema";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { getConnection } from "@/lib/google-sheets";
import { JobError, MAX_JOB_SIZE, createJob, deleteJobs } from "@/lib/jobs";

const PAGE_LIMIT = 100;

const Body = z.object({
	name: z.string().trim().min(1).max(200),
	columns: z.array(z.string().max(100)).max(30).default([]),
	contacts: z
		.array(z.object({ email: z.string().max(320), contact: z.record(z.string(), z.string()).optional(), row: z.number().int().nonnegative().optional() }))
		.min(1)
		.max(MAX_JOB_SIZE),
	skipKinds: z.array(z.enum(["format", "typo", "disposable", "role"])).default([]),
	/** Email the user when the list finishes. */
	notifyEmail: z.boolean().default(false),
	/** Copy safe, risky and invalid results from your checks in the last N days instead of checking again. */
	reuseDays: z.number().int().min(0).max(90).default(0),
	/** Write results back to the Google Sheet the list came from. */
	sheet: z.object({
		spreadsheetId: z.string().regex(/^[\w-]{20,100}$/),
		sheetId: z.number().int().nonnegative(),
		title: z.string().max(300),
		tab: z.string().max(300),
		emailColumn: z.number().int().nonnegative().max(18_277),
		headerRow: z.number().int().nonnegative().nullable(),
		width: z.number().int().positive().max(18_278),
	}).optional(),
});

/** Starts a bulk job from an uploaded or pasted list. */
export async function POST(req: Request) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request.");
	const { sheet, ...list } = parsed.data;
	if (sheet && !(await getConnection(user.id))) return jsonError("Connect your Google account again to write results to the sheet.", 409);
	if (sheet && list.contacts.some((c) => c.row === undefined)) return jsonError("Import the sheet again before starting.");
	try {
		const created = await createJob({ userId: user.id, kind: sheet ? "sheets" : user.viaKey ? "api" : "bulk", priority: 0, ...list, sheet });
		await logActivity(user.id, "bulk_job_created", { jobId: created.job.id, total: created.job.total, queued: created.queued, skipped: created.skipped, duplicates: created.duplicates, reused: created.reused, ...(sheet ? { sheet: sheet.spreadsheetId } : {}) });
		return NextResponse.json({ id: created.job.id, total: created.job.total, unique: created.job.total - created.duplicates, queued: created.queued, skipped: created.skipped, duplicates: created.duplicates, reused: created.reused });
	} catch (err) {
		if (err instanceof JobError) return jsonError(err.message, err.status);
		throw err;
	}
}

const Delete = z.object({ ids: z.array(z.string()).min(1).max(PAGE_LIMIT) });

/** DELETE /api/jobs {"ids": ["…"]} – delete finished or stopped jobs with their results. */
export async function DELETE(req: Request) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const parsed = Delete.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError(`Choose between 1 and ${PAGE_LIMIT} items to delete.`);
	try {
		const deleted = await deleteJobs(parsed.data.ids, user.id);
		await logActivity(user.id, "jobs_deleted", { jobIds: parsed.data.ids, deleted });
		return NextResponse.json({ deleted });
	} catch (err) {
		if (err instanceof JobError) return jsonError(err.message, err.status);
		throw err;
	}
}

/** The user's jobs, newest first. */
export async function GET(req: Request) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const rows = await db.select().from(job).where(eq(job.userId, user.id)).orderBy(desc(job.createdAt)).limit(100);
	return NextResponse.json({ jobs: rows });
}
