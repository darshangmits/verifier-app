import { jsonError } from "@/lib/api";
import { jobExport } from "@/lib/job-data";
import { findSharedJob } from "@/lib/jobs";

/** GET /api/share/:token/export?filter=…&format=… – download the shared list. */
export async function GET(req: Request, ctx: RouteContext<"/api/share/[token]/export">) {
	const j = await findSharedJob((await ctx.params).token);
	if (!j) return jsonError("This link isn't shared any more.", 404);
	return jobExport(j, new URL(req.url).searchParams);
}
