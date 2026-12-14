import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { job, task } from "@/db/app-schema";
import { jsonError } from "@/lib/api";
import { getDispatcherStatus } from "@/lib/jobs";
import { PUBLIC_USER_ID } from "@/lib/public-check";
import { rowStatus, summarize } from "@/lib/results";

/** GET /api/public/check/:id – the result of a home-page check (summary only, no raw server data). */
export async function GET(_req: Request, ctx: RouteContext<"/api/public/check/[id]">) {
	const id = (await ctx.params).id;
	if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError("Not found.", 404);
	const [row] = await db.select({ t: task }).from(task)
		.innerJoin(job, eq(job.id, task.jobId))
		.where(and(eq(job.id, id), eq(job.userId, PUBLIC_USER_ID)));
	if (!row) return jsonError("Not found.", 404);
	const t = row.t;
	const status = rowStatus(t.status, t.reachable);
	const pending = status === "queued" || status === "running";
	const fix = (t.result as { skipped?: { fix?: string | null } } | null)?.skipped?.fix ?? null;
	const s = summarize(t.email, status, t.result, t.skipReason, fix);
	return NextResponse.json({
		pending,
		checkerOnline: pending ? (await getDispatcherStatus()).online : true,
		result: {
			email: t.email, status, next: s.next, reason: s.reason, suggestion: s.suggestion,
			catchAll: s.catchAll, disposable: s.disposable, role: s.role, free: s.free,
		},
	});
}
