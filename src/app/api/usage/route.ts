import { NextResponse } from "next/server";
import { apiUser } from "@/lib/api";
import { getDispatcherStatus, getUsage } from "@/lib/jobs";

export async function GET(req: Request) {
	const user = await apiUser(req, { allowKey: true });
	if (user instanceof NextResponse) return user;
	const [usage, dispatcher] = await Promise.all([getUsage(user.id), getDispatcherStatus()]);
	return NextResponse.json({ ...usage, checker: { online: dispatcher.online, pausedUntil: dispatcher.pausedUntil ?? null, mailBlocked: dispatcher.mailBlocked } });
}
