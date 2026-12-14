import { NextResponse } from "next/server";
import { apiUser, jsonError } from "@/lib/api";
import { GoogleNotConnected, accessTokenFor } from "@/lib/google-sheets";

/**
 * A short-lived access token for the Google Picker in the browser. It only
 * reaches files the user picks (drive.file scope).
 */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	try {
		const token = await accessTokenFor(user.id);
		return NextResponse.json({ accessToken: token.accessToken }, { headers: { "cache-control": "no-store" } });
	} catch (err) {
		if (err instanceof GoogleNotConnected) return jsonError("Connect your Google account first.", 409);
		console.error("[google] token refresh failed", err);
		return jsonError("Couldn't reach Google. Please try again.", 502);
	}
}
