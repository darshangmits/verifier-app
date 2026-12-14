import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, jsonError } from "@/lib/api";
import { domainsWithoutMail } from "@/lib/mail-domain";

const Body = z.object({ domains: z.array(z.string().trim().toLowerCase().min(3).max(253)).max(200) });

/** Which suspected-typo domains can't receive email, so the upload preview matches the job. */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Send up to 200 domains.");
	return NextResponse.json({ noMail: [...await domainsWithoutMail(parsed.data.domains)] });
}
