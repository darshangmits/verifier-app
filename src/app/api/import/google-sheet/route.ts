import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, jsonError } from "@/lib/api";
import { GoogleApiError, getSpreadsheet, getValues, quoteTab } from "@/lib/google-api";
import { GoogleNotConnected, accessTokenFor } from "@/lib/google-sheets";

const Body = z.object({
	spreadsheetId: z.string().regex(/^[\w-]{20,100}$/),
	sheetId: z.number().int().nonnegative().optional(),
});
// Header plus the job limit, with room for blank rows between contacts.
const MAX_ROWS = 20_000;

/** Reads one tab of a sheet the user picked in the Google Picker. */
export async function POST(req: Request) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const parsed = Body.safeParse(await req.json().catch(() => null));
	if (!parsed.success) return jsonError("Choose a Google Sheet.");
	const { spreadsheetId, sheetId } = parsed.data;
	try {
		const { accessToken } = await accessTokenFor(user.id);
		const { title, tabs } = await getSpreadsheet(spreadsheetId, accessToken);
		const tab = sheetId === undefined ? tabs[0] : tabs.find((t) => t.sheetId === sheetId);
		if (!tab) return jsonError(sheetId === undefined ? "This file has no sheet tabs with cells." : "That tab no longer exists. Choose the sheet again.");
		if (tab.rowCount > MAX_ROWS * 5) return jsonError(`The tab “${tab.title}” has ${tab.rowCount.toLocaleString("en-US")} rows. Split it into tabs of up to 10,000 contacts.`);
		const rows = await getValues(spreadsheetId, quoteTab(tab.title), accessToken);
		if (rows.length > MAX_ROWS) return jsonError(`The tab “${tab.title}” has more than 10,000 contacts. Split it into smaller tabs.`);
		return NextResponse.json({
			spreadsheetId,
			title,
			tabs: tabs.map((t) => ({ sheetId: t.sheetId, title: t.title })),
			sheetId: tab.sheetId,
			tab: tab.title,
			rows,
		});
	} catch (err) {
		if (err instanceof GoogleNotConnected) return jsonError("Connect your Google account first.", 409);
		if (err instanceof GoogleApiError && (err.status === 403 || err.status === 404)) {
			return jsonError("This app can't open that file. Choose it again with “Choose from Google Drive”.", 403);
		}
		console.error("[google] sheet import failed", err);
		return jsonError("Couldn't read the sheet from Google. Please try again.", 502);
	}
}
