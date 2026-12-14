import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { auth } from "@/lib/auth";
import { DRIVE_FILE_SCOPE, exchangeCode, idTokenEmail } from "@/lib/google-api";
import { STATE_COOKIE, parseStateCookie } from "@/lib/google-oauth";
import { googleSheetsConfig, saveConnection } from "@/lib/google-sheets";

function same(a: string, b: string) {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

/** Google sends the user back here after they allow (or refuse) access. */
export async function GET(req: NextRequest) {
	const url = new URL(req.url);
	const saved = parseStateCookie(req.cookies.get(STATE_COOKIE)?.value);
	const back = (returnTo: string, notice: string) => {
		const res = NextResponse.redirect(new URL(`${returnTo}?google=${notice}`, req.url));
		res.cookies.delete({ name: STATE_COOKIE, path: "/api/google" });
		return res;
	};
	if (!saved || !same(saved.state, url.searchParams.get("state") ?? "")) return back("/dashboard/account", "expired");
	const session = await auth.api.getSession({ headers: req.headers });
	if (!session || session.user.id !== saved.userId || session.user.banned || session.session.impersonatedBy) return back(saved.returnTo, "expired");
	if (url.searchParams.get("error")) return back(saved.returnTo, "denied");
	const config = googleSheetsConfig();
	const code = url.searchParams.get("code");
	if (!config || !code) return back(saved.returnTo, "error");

	try {
		const tokens = await exchangeCode({ clientId: config.clientId, clientSecret: config.clientSecret, code, redirectUri: config.redirectUri });
		// Google lets people untick individual permissions on the consent screen.
		if (!tokens.scope.split(" ").includes(DRIVE_FILE_SCOPE)) return back(saved.returnTo, "scope");
		if (!tokens.refreshToken) return back(saved.returnTo, "error");
		const email = idTokenEmail(tokens.idToken);
		await saveConnection(session.user.id, tokens.refreshToken, tokens.scope, email);
		await logActivity(session.user.id, "google_connected", { googleEmail: email });
		return back(saved.returnTo, "connected");
	} catch (err) {
		console.error("[google] could not finish connecting", err);
		return back(saved.returnTo, "error");
	}
}
