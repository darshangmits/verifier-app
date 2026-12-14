import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { apiUser, jsonError } from "@/lib/api";
import { ApiKeyError, revokeApiKey } from "@/lib/api-keys";

/** DELETE /api/keys/:id – revokes a key at once. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/keys/[id]">) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const id = (await ctx.params).id;
	try {
		await revokeApiKey(user.id, id);
		await logActivity(user.id, "api_key_revoked", { keyId: id });
		return NextResponse.json({ revoked: true });
	} catch (err) {
		if (err instanceof ApiKeyError) return jsonError(err.message, err.status);
		throw err;
	}
}
