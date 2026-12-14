import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { JobError, createJob } from "@/lib/jobs";

const Body = z.object({ email: z.string().trim().min(3).max(320) });

/** Queues one address ahead of lists. The page polls the job until it's done. */
export async function POST(req: Request) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Enter an email address.");
	try {
		const created = await createJob({
			userId: user.id,
			kind: "single",
			name: parsed.data.email,
			contacts: [{ email: parsed.data.email }],
			priority: 10,
		});
		await logActivity(user.id, "single_check", { jobId: created.job.id });
		return NextResponse.json({ id: created.job.id });
	} catch (err) {
		if (err instanceof JobError) return jsonError(err.message, err.status);
		throw err;
	}
}
