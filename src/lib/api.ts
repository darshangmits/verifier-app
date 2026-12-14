import "server-only";
import { NextResponse } from "next/server";
import { ApiKeyError, userFromApiKey } from "@/lib/api-keys";
import { auth } from "@/lib/auth";

/** `viaKey` is set when an API key authenticated the request. */
export type ApiUser = { id: string; role?: string | null; banned?: boolean | null; name: string; email: string; viaKey?: boolean };

/**
 * The signed-in user for an API route, or a 401/403 response to return.
 * With `allowKey`, an `Authorization: Bearer ev_…` API key also works; routes
 * that manage the account itself (keys, Google, password) leave it off.
 */
export async function apiUser(req: Request, opts: { allowKey?: boolean } = {}): Promise<ApiUser | NextResponse> {
	if (opts.allowKey && req.headers.has("authorization")) {
		try {
			const owner = await userFromApiKey(req);
			// A key never carries admin powers, such as opening other users' lists.
			if (owner) return { id: owner.id, role: "user", banned: owner.banned, name: owner.name, email: owner.email, viaKey: true };
		} catch (err) {
			if (err instanceof ApiKeyError) return jsonError(err.message, err.status);
			throw err;
		}
	}
	const session = await auth.api.getSession({ headers: req.headers });
	if (!session) return NextResponse.json({ error: "Please log in." }, { status: 401 });
	if (session.user.banned) return NextResponse.json({ error: "This account is suspended." }, { status: 403 });
	if (session.session.impersonatedBy) return NextResponse.json({ error: "Please sign in with your own account." }, { status: 403 });
	return session.user;
}

export function jsonError(message: string, status = 400) {
	return NextResponse.json({ error: message }, { status });
}
