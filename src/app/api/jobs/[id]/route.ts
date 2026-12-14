import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { jobProgress } from "@/lib/job-data";
import { JobError, findJob, renameJob } from "@/lib/jobs";

const Rename = z.object({ name: z.string().trim().min(1, "Enter a name.").max(200, "Use 200 characters or fewer.") });

/** PATCH /api/jobs/:id {"name": "…"} – rename one of your own jobs. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/jobs/[id]">) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const id = (await ctx.params).id;
	const parsed = Rename.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Enter a name.");
	try {
		const name = await renameJob(id, user.id, parsed.data.name);
		await logActivity(user.id, "job_renamed", { jobId: id });
		return NextResponse.json({ name });
	} catch (err) {
		if (err instanceof JobError) return jsonError(err.message, err.status);
		throw err;
	}
}

/** Job progress: counts per status plus what the queue is waiting on. */
export async function GET(req: Request, ctx: RouteContext<"/api/jobs/[id]">) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const j = await findJob((await ctx.params).id, user);
	if (!j) return jsonError("Not found.", 404);
	return NextResponse.json(await jobProgress(j));
}
