import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { WebhookError, deleteWebhook, getWebhook, saveWebhook } from "@/lib/webhooks";

/** GET /api/webhook – your webhook URL, signing secret and last delivery. */
export async function GET(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	return NextResponse.json({ webhook: await getWebhook(user.id) });
}

const Body = z.object({ url: z.string().max(500), rotateSecret: z.boolean().default(false) });

/** PUT /api/webhook {"url": "https://…", "rotateSecret": false} */
export async function PUT(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Enter a webhook URL.");
	try {
		const saved = await saveWebhook(user.id, parsed.data.url, parsed.data.rotateSecret);
		await logActivity(user.id, "webhook_saved", { rotated: parsed.data.rotateSecret });
		return NextResponse.json({ webhook: saved });
	} catch (err) {
		if (err instanceof WebhookError) return jsonError(err.message, err.status);
		throw err;
	}
}

/** DELETE /api/webhook – stop sending webhooks. */
export async function DELETE(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	await deleteWebhook(user.id);
	await logActivity(user.id, "webhook_deleted");
	return NextResponse.json({ deleted: true });
}
