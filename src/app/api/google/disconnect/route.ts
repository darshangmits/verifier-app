import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { apiUser } from "@/lib/api";
import { removeConnection } from "@/lib/google-sheets";

/** Forgets the user's Google connection and revokes it at Google. Sheets already linked stop updating. */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	if (await removeConnection(user.id)) await logActivity(user.id, "google_disconnected");
	return NextResponse.json({ ok: true });
}
