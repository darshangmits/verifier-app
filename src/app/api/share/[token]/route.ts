import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { jobProgress } from "@/lib/job-data";
import { findSharedJob } from "@/lib/jobs";

/** GET /api/share/:token – progress of a shared list, for anyone with the link. */
export async function GET(_req: Request, ctx: RouteContext<"/api/share/[token]">) {
	const j = await findSharedJob((await ctx.params).token);
	if (!j) return jsonError("This link isn't shared any more.", 404);
	return NextResponse.json(await jobProgress(j, { shared: true }), { headers: { "x-robots-tag": "noindex" } });
}
