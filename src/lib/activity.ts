import { db } from "@/db";
import { activity } from "@/db/app-schema";

/** Records an event for the admin activity log. Never throws. */
export async function logActivity(
	userId: string | null,
	type: string,
	meta: Record<string, unknown> = {},
	status: "ok" | "failed" = "ok",
) {
	try {
		await db.insert(activity).values({ userId, type, meta, status });
	} catch (err) {
		console.error("[activity] could not record", type, err);
	}
}
