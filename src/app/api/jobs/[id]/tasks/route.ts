import { NextResponse } from "next/server";
import { apiUser, jsonError } from "@/lib/api";
import { jobRows } from "@/lib/job-data";
import { findJob } from "@/lib/jobs";

/**
 * Table rows for a job, summarised (no raw engine data). With `?since=<iso>`
 * only rows that changed after that time are returned, so polling stays cheap.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/jobs/[id]/tasks">) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const j = await findJob((await ctx.params).id, user);
	if (!j) return jsonError("Not found.", 404);
	return NextResponse.json(await jobRows(j.id, new URL(req.url).searchParams.get("since")));
}
