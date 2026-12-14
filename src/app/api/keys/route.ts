import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { ApiKeyError, createApiKey, listApiKeys } from "@/lib/api-keys";

/** GET /api/keys – your active API keys (never the keys themselves). */
export async function GET(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	return NextResponse.json({ keys: await listApiKeys(user.id) });
}

const Body = z.object({ name: z.string().trim().min(1, "Give the key a name.").max(60) });

/** POST /api/keys {"name": "…"} – creates a key; the response is the only time it's shown. */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Give the key a name.");
	try {
		const key = await createApiKey(user.id, parsed.data.name);
		await logActivity(user.id, "api_key_created", { keyId: key.id, name: key.name });
		return NextResponse.json(key);
	} catch (err) {
		if (err instanceof ApiKeyError) return jsonError(err.message, err.status);
		throw err;
	}
}
