import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { JobError, RECHECKABLE, type Recheckable, cancelJob, findJob, recheckJob, setJobPaused, setJobShare } from "@/lib/jobs";
import { AdminError } from "@/lib/admin-store";

/**
 * POST /api/jobs/:id/cancel  – stop a job; addresses not yet checked are cancelled.
 * POST /api/jobs/:id/pause   – stop claiming new checks and retain pending work.
 * POST /api/jobs/:id/resume  – continue the same job's unfinished checks.
 * POST /api/jobs/:id/recheck – queue the job's "unknown" addresses again, or those
 *                              with the results in the body: {"results": ["risky", "failed"]}.
 * POST /api/jobs/:id/share   – turn on a read-only link: {"path": "/share/<token>"}.
 * POST /api/jobs/:id/unshare – turn the link off; it stops working at once.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/jobs/[id]/[action]">) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const { id, action } = await ctx.params;
	const j = await findJob(id, user);
	if (!j) return jsonError("Not found.", 404);

	try {
		if (action === "pause" || action === "resume") {
			const status = await setJobPaused(j.id, user.id, action === "pause");
			await logActivity(user.id, action === "pause" ? "job_paused" : "job_resumed", { jobId: j.id });
			return NextResponse.json({ status });
		}
		if (action === "share" || action === "unshare") {
			const token = await setJobShare(j.id, user.id, action === "share");
			await logActivity(user.id, action === "share" ? "job_shared" : "job_unshared", { jobId: j.id });
			// The page builds the link from its own address: behind the proxy this one may be internal.
			return NextResponse.json({ token, path: token ? `/share/${token}` : null });
		}
		if (action === "cancel" || action === "stop") {
			const cancelled = await cancelJob(j.id, user.id);
			await logActivity(user.id, "job_cancelled", { jobId: j.id, cancelled });
			return NextResponse.json({ cancelled });
		}
		if (action === "recheck") {
			const body = await req.json().catch(() => null) as { results?: unknown } | null;
			const results = body?.results ?? ["unknown"];
			if (!Array.isArray(results) || !results.every((r) => RECHECKABLE.includes(r))) {
				return jsonError(`"results" must list some of: ${RECHECKABLE.join(", ")}.`, 400);
			}
			const requeued = await recheckJob(j.id, user.id, results as Recheckable[]);
			await logActivity(user.id, "job_recheck", { jobId: j.id, requeued, results });
			return NextResponse.json({ requeued });
		}
	} catch (err) {
		if (err instanceof JobError || err instanceof AdminError) return jsonError(err.message, err.status);
		throw err;
	}

	return jsonError("Unknown action.", 404);
}
