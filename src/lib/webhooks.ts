import "server-only";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { webhook } from "@/db/app-schema";
import { open, seal } from "@/lib/secret-box";
import { sendWebhook, webhookUrlProblem } from "@/lib/webhook-send";

export class WebhookError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

const appSecret = () => process.env.BETTER_AUTH_SECRET ?? "";

/** The user's webhook, with its signing secret, or null. */
export async function getWebhook(userId: string) {
	const [row] = await db.select().from(webhook).where(eq(webhook.userId, userId));
	if (!row) return null;
	let secret: string | null = null;
	try {
		secret = open(row.secret, appSecret());
	} catch {
		// Sealed with an older BETTER_AUTH_SECRET: the user needs a new secret.
	}
	return { url: row.url, secret, createdAt: row.createdAt, lastAttemptAt: row.lastAttemptAt, lastStatus: row.lastStatus, lastError: row.lastError };
}

/** Saves the URL. A new secret is made the first time, or when asked to rotate. */
export async function saveWebhook(userId: string, url: string, rotate = false) {
	const problem = webhookUrlProblem(url);
	if (problem) throw new WebhookError(problem);
	const current = await getWebhook(userId);
	const secret = !current?.secret || rotate ? `whsec_${randomBytes(24).toString("base64url")}` : current.secret;
	const sealed = seal(secret, appSecret());
	await db.insert(webhook).values({ userId, url: url.trim(), secret: sealed })
		.onConflictDoUpdate({ target: webhook.userId, set: { url: url.trim(), secret: sealed } });
	return getWebhook(userId);
}

export async function deleteWebhook(userId: string) {
	await db.delete(webhook).where(eq(webhook.userId, userId));
}

/** Sends a "webhook.test" event and records the outcome like a real delivery. */
export async function testWebhook(userId: string) {
	const current = await getWebhook(userId);
	if (!current) throw new WebhookError("Save a webhook URL first.", 404);
	if (!current.secret) throw new WebhookError("Create a new signing secret first: the server's secret key changed.", 409);
	const result = await sendWebhook(current.url, current.secret, "webhook.test", { sentAt: new Date().toISOString() });
	await db.update(webhook).set({ lastAttemptAt: new Date(), lastStatus: result.status, lastError: result.error }).where(eq(webhook.userId, userId));
	return result;
}
