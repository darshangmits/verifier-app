import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { MAX_REPORT_EMAILS, recordDeliveryReports } from "@/lib/feedback";

const Body = z.object({
	emails: z.array(z.string().max(320)).min(1).max(MAX_REPORT_EMAILS),
	outcome: z.enum(["bounced", "delivered"]),
});

/**
 * POST /api/feedback {"emails": [...], "outcome": "bounced" | "delivered"}
 * Records what happened when these addresses were sent to, to measure accuracy.
 */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError(`Send 1 to ${MAX_REPORT_EMAILS.toLocaleString("en-US")} addresses and an outcome of "bounced" or "delivered".`);
	const result = await recordDeliveryReports(user.id, parsed.data.emails, parsed.data.outcome);
	await logActivity(user.id, "delivery_reported", { outcome: parsed.data.outcome, saved: result.saved, matched: result.matched });
	return NextResponse.json(result);
}
