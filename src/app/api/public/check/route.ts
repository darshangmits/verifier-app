import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api";
import { PublicCheckError, startPublicCheck, visitorIp } from "@/lib/public-check";

// `website` is a field people never see; simple bots fill it in.
const Body = z.object({ email: z.string().trim().min(3).max(320), website: z.string().max(200).optional() });

/** POST /api/public/check {"email": "…"} – a free check from the home page, no account needed. */
export async function POST(req: Request) {
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Enter an email address.");
	if (parsed.data.website) return jsonError("Please try again.", 400);
	const ip = visitorIp(req);
	if (!ip) return jsonError("We couldn't tell where this request came from. Please sign up to check addresses.", 400);
	try {
		return NextResponse.json({ id: await startPublicCheck(parsed.data.email, ip) });
	} catch (err) {
		if (err instanceof PublicCheckError) return jsonError(err.message, err.status);
		throw err;
	}
}
