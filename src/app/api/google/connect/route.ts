import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { DRIVE_FILE_SCOPE } from "@/lib/google-api";
import { STATE_COOKIE, safeReturnPath, stateCookieValue } from "@/lib/google-oauth";
import { googleSheetsConfig } from "@/lib/google-sheets";

/** Sends the user to Google to allow access to the sheets they pick. */
export async function GET(req: Request) {
	const url = new URL(req.url);
	const returnTo = safeReturnPath(url.searchParams.get("returnTo"));
	const session = await auth.api.getSession({ headers: req.headers });
	if (!session || session.user.banned || session.session.impersonatedBy) return NextResponse.redirect(new URL("/login", req.url));
	const config = googleSheetsConfig();
	if (!config) return NextResponse.redirect(new URL(`${returnTo}?google=unavailable`, req.url));

	const state = randomBytes(24).toString("base64url");
	const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
	google.search = new URLSearchParams({
		client_id: config.clientId,
		redirect_uri: config.redirectUri,
		response_type: "code",
		scope: `openid email ${DRIVE_FILE_SCOPE}`,
		access_type: "offline",
		// Always ask, so Google returns a refresh token even on a repeat connection.
		prompt: "consent",
		include_granted_scopes: "true",
		login_hint: session.user.email,
		state,
	}).toString();
	const res = NextResponse.redirect(google);
	res.cookies.set(STATE_COOKIE, stateCookieValue(state, session.user.id, returnTo), {
		httpOnly: true,
		secure: config.redirectUri.startsWith("https:"),
		sameSite: "lax",
		path: "/api/google",
		maxAge: 600,
	});
	return res;
}
