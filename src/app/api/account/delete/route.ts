import { and, eq, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { account } from "@/db/auth-schema";
import { AccountDeleteError, deleteBlocker, deleteOwnAccount } from "@/lib/account-delete";
import { apiUser, jsonError } from "@/lib/api";
import { auth } from "@/lib/auth";
import { removeConnection } from "@/lib/google-sheets";

const Body = z.object({ confirm: z.string().max(320), password: z.string().max(1024).optional() });

/** Without a password, the sign-in must be this recent: proof the person at the keyboard just signed in. */
const RECENT_SIGN_IN_MS = 60 * 60 * 1000;

/** POST /api/account/delete {"confirm": "<your email>", "password": "…"} – deletes the signed-in account and all its data. */
export async function POST(req: Request) {
	// Session only: an API key must never be able to delete its owner.
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Type your email address to confirm.");
	if (parsed.data.confirm.trim().toLowerCase() !== user.email.toLowerCase()) return jsonError("The email you typed doesn't match your account.");

	const [credential] = await db.select({ id: account.id }).from(account)
		.where(and(eq(account.userId, user.id), eq(account.providerId, "credential"), isNotNull(account.password))).limit(1);
	if (credential) {
		if (!parsed.data.password) return jsonError("Enter your password.");
		try {
			await auth.api.verifyPassword({ body: { password: parsed.data.password }, headers: req.headers });
		} catch {
			return jsonError("Your password is wrong.", 403);
		}
	} else {
		const session = await auth.api.getSession({ headers: req.headers });
		const signedInAt = session ? new Date(session.session.createdAt).getTime() : 0;
		if (Date.now() - signedInAt > RECENT_SIGN_IN_MS) {
			return jsonError("For your security, log out and sign in with Google again, then delete your account within an hour.", 403);
		}
	}

	const blocker = await deleteBlocker(user.id);
	if (blocker) return jsonError(blocker, 409);
	try {
		// Revoke Google access first: deleting the account would only drop our copy of the token.
		await removeConnection(user.id);
		await deleteOwnAccount(user.id);
	} catch (err) {
		if (err instanceof AccountDeleteError) return jsonError(err.message, err.status);
		throw err;
	}
	return NextResponse.json({ ok: true });
}
