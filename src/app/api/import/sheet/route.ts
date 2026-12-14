import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, jsonError } from "@/lib/api";
import { isSheetDownloadHost, sheetCsvUrl, sheetNameFromDisposition } from "@/lib/google-sheet";

const Body = z.object({ url: z.string().trim().min(1).max(2000) });
const MAX_BYTES = 10 * 1024 * 1024;
const NOT_PUBLIC = "This sheet isn't public. In Google Sheets, click Share and set General access to “Anyone with the link”, or download it as CSV and upload the file.";

/**
 * Downloads a public Google Sheet as CSV for the bulk page to parse. Redirects
 * are followed by hand so the server only ever talks to Google's hosts.
 */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Paste a Google Sheets link.");
	const start = sheetCsvUrl(parsed.data.url);
	if (!start) return jsonError("That doesn't look like a Google Sheets link. It should start with https://docs.google.com/spreadsheets/");

	let res: Response | null = null;
	let next = start;
	try {
		for (let hop = 0; hop < 5; hop++) {
			res = await fetch(next, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { accept: "text/csv" } });
			const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
			if (!location) break;
			const target = new URL(location, next);
			if (target.protocol !== "https:" || !isSheetDownloadHost(target.hostname)) return jsonError(NOT_PUBLIC);
			next = target.toString();
			res = null;
		}
	} catch {
		return jsonError("Couldn't reach Google Sheets. Please try again in a moment.", 502);
	}
	if (!res) return jsonError("Google Sheets redirected too many times. Download the sheet as CSV and upload it instead.", 502);
	if (res.status === 401 || res.status === 403) return jsonError(NOT_PUBLIC);
	if (res.status === 404) return jsonError("That sheet or tab doesn't exist. Check the link and try again.");
	if (!res.ok) return jsonError(`Google Sheets returned an error (${res.status}). Please try again.`, 502);
	if (!/text\/(csv|plain)/i.test(res.headers.get("content-type") ?? "")) return jsonError(NOT_PUBLIC);
	if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return jsonError("That sheet is larger than 10 MB. Split it into smaller sheets.");

	const reader = res.body?.getReader();
	if (!reader) return jsonError("Google Sheets sent an empty file.");
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BYTES) {
			await reader.cancel();
			return jsonError("That sheet is larger than 10 MB. Split it into smaller sheets.");
		}
		chunks.push(value);
	}
	const csv = new TextDecoder().decode(Buffer.concat(chunks));
	const name = sheetNameFromDisposition(res.headers.get("content-disposition")) ?? "Google Sheet";
	return NextResponse.json({ name, csv });
}
