import { apiUser, jsonError } from "@/lib/api";
import { jobExport } from "@/lib/job-data";
import { findJob } from "@/lib/jobs";

/** GET /api/jobs/:id/export?filter=usable&format=xlsx – the job as CSV (default) or Excel, original columns first. */
export async function GET(req: Request, ctx: RouteContext<"/api/jobs/[id]/export">) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof Response) return user;
	const j = await findJob((await ctx.params).id, user);
	if (!j) return jsonError("Not found.", 404);
	return jobExport(j, new URL(req.url).searchParams);
}
