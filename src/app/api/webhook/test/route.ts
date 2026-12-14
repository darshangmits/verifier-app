import { NextResponse } from "next/server";
import { apiUser, jsonError } from "@/lib/api";
import { WebhookError, testWebhook } from "@/lib/webhooks";

/** POST /api/webhook/test – sends a "webhook.test" event now and reports the answer. */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	try {
		return NextResponse.json(await testWebhook(user.id));
	} catch (err) {
		if (err instanceof WebhookError) return jsonError(err.message, err.status);
		throw err;
	}
}
