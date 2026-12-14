import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { jobRows } from "@/lib/job-data";
import { findSharedJob } from "@/lib/jobs";

/** GET /api/share/:token/tasks – the shared list's rows, read-only. */
export async function GET(req: Request, ctx: RouteContext<"/api/share/[token]/tasks">) {
	const j = await findSharedJob((await ctx.params).token);
	if (!j) return jsonError("This link isn't shared any more.", 404);
	return NextResponse.json(await jobRows(j.id, new URL(req.url).searchParams.get("since")), { headers: { "x-robots-tag": "noindex" } });
}
