// Small Google OAuth and Sheets API client. Shared by the website and the
// dispatcher, so it only uses fetch and takes credentials explicitly.

/** Lets the app open only the sheets the user picks, read and write. */
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export class GoogleApiError extends Error {
	constructor(message: string, readonly status: number, readonly reason: string | null = null) {
		super(message);
	}
}

async function googleJson<T>(url: string, init: RequestInit): Promise<T> {
	const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const err = body?.error;
		const reason = typeof err === "string" ? err : typeof err?.status === "string" ? err.status : null;
		const message = typeof err?.message === "string" ? err.message : typeof body?.error_description === "string" ? body.error_description : `Google answered ${res.status}`;
		throw new GoogleApiError(message, res.status, reason);
	}
	return body as T;
}

export type TokenSet = { accessToken: string; expiresAt: number; refreshToken: string | null; scope: string; idToken: string | null };

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string };

function tokenSet(t: TokenResponse): TokenSet {
	return {
		accessToken: t.access_token,
		expiresAt: Date.now() + (t.expires_in - 60) * 1000,
		refreshToken: t.refresh_token ?? null,
		scope: t.scope ?? "",
		idToken: t.id_token ?? null,
	};
}

export async function exchangeCode(opts: { clientId: string; clientSecret: string; code: string; redirectUri: string }) {
	return tokenSet(await googleJson<TokenResponse>("https://oauth2.googleapis.com/token", {
		method: "POST",
		body: new URLSearchParams({ grant_type: "authorization_code", code: opts.code, client_id: opts.clientId, client_secret: opts.clientSecret, redirect_uri: opts.redirectUri }),
	}));
}

/** Throws GoogleApiError with reason "invalid_grant" when the user removed access. */
export async function refreshAccessToken(opts: { clientId: string; clientSecret: string; refreshToken: string }) {
	return tokenSet(await googleJson<TokenResponse>("https://oauth2.googleapis.com/token", {
		method: "POST",
		body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: opts.refreshToken, client_id: opts.clientId, client_secret: opts.clientSecret }),
	}));
}

export async function revokeToken(token: string) {
	await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) }).catch(() => {});
}

/** The email in an ID token received straight from Google's token endpoint (no signature check needed). */
export function idTokenEmail(idToken: string | null): string | null {
	try {
		const payload = JSON.parse(Buffer.from(idToken!.split(".")[1], "base64url").toString("utf8"));
		return typeof payload.email === "string" ? payload.email : null;
	} catch {
		return null;
	}
}

export type SheetTab = { sheetId: number; title: string; rowCount: number; columnCount: number };

export async function getSpreadsheet(spreadsheetId: string, token: string): Promise<{ title: string; tabs: SheetTab[] }> {
	const fields = "properties.title,sheets.properties(sheetId,title,index,sheetType,gridProperties(rowCount,columnCount))";
	const body = await googleJson<{
		properties: { title: string };
		sheets?: { properties: { sheetId: number; title: string; index: number; sheetType?: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[];
	}>(`${SHEETS}/${encodeURIComponent(spreadsheetId)}?fields=${encodeURIComponent(fields)}`, { headers: { authorization: `Bearer ${token}` } });
	return {
		title: body.properties.title,
		tabs: (body.sheets ?? [])
			.map((s) => s.properties)
			.filter((p) => (p.sheetType ?? "GRID") === "GRID")
			.sort((a, b) => a.index - b.index)
			.map((p) => ({ sheetId: p.sheetId, title: p.title, rowCount: p.gridProperties?.rowCount ?? 0, columnCount: p.gridProperties?.columnCount ?? 0 })),
	};
}

/**
 * Cell text of a range, padded so `rows[r][c]` is row r, column c of the tab
 * (0-based), whatever the range's first cell.
 */
export async function getValues(spreadsheetId: string, range: string, token: string): Promise<string[][]> {
	const body = await googleJson<{ range: string; values?: unknown[][] }>(
		`${SHEETS}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`,
		{ headers: { authorization: `Bearer ${token}` } },
	);
	const start = rangeStart(body.range);
	const pad = Array<string>(start.column).fill("");
	return [
		...Array.from({ length: start.row }, () => [] as string[]),
		...(body.values ?? []).map((r) => [...pad, ...r.map((v) => (v == null ? "" : String(v)))]),
	];
}

export async function updateValues(spreadsheetId: string, data: { range: string; values: string[][] }[], token: string) {
	await googleJson(`${SHEETS}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify({ valueInputOption: "RAW", data }),
	});
}

export async function batchUpdate(spreadsheetId: string, requests: unknown[], token: string) {
	await googleJson(`${SHEETS}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify({ requests }),
	});
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
	let name = "";
	for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
	return name;
}

export function quoteTab(tab: string) {
	return `'${tab.replace(/'/g, "''")}'`;
}

/** A1 range from 0-based coordinates; omit the end row for a whole column from `row`. */
export function a1(tab: string, column: number, row: number, endColumn = column, endRow?: number) {
	return `${quoteTab(tab)}!${columnName(column)}${row + 1}:${columnName(endColumn)}${endRow === undefined ? "" : endRow + 1}`;
}

/** First cell of an A1 range such as `'My tab'!B3:D9`, 0-based. */
export function rangeStart(range: string): { row: number; column: number } {
	const m = /!\$?([A-Z]+)?\$?(\d+)?/.exec(range.slice(range.lastIndexOf("!")));
	const letters = m?.[1] ?? "A";
	let column = 0;
	for (const ch of letters) column = column * 26 + (ch.charCodeAt(0) - 64);
	return { row: m?.[2] ? Number(m[2]) - 1 : 0, column: column - 1 };
}

export function sheetUrl(spreadsheetId: string, sheetId?: number) {
	return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${sheetId === undefined ? "" : `#gid=${sheetId}`}`;
}
