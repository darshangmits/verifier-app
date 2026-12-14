/**
 * Turns a Google Sheets link into its CSV download URL. Accepts the normal
 * editor/view link (`/spreadsheets/d/<id>/edit#gid=<tab>`) and "Publish to
 * web" links (`/spreadsheets/d/e/<id>/pubhtml`). Returns null for anything
 * that isn't a docs.google.com spreadsheet link.
 */
export function sheetCsvUrl(link: string): string | null {
	let url: URL;
	try {
		url = new URL(link.trim());
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
	const gid = /(?:^|[#&?])gid=(\d+)/.exec(url.hash + url.search)?.[1];
	const published = /^\/spreadsheets\/d\/e\/([\w-]+)/.exec(url.pathname);
	if (published) {
		const out = new URL(`https://docs.google.com/spreadsheets/d/e/${published[1]}/pub`);
		out.searchParams.set("output", "csv");
		if (gid) out.searchParams.set("gid", gid);
		return out.toString();
	}
	const id = /^\/spreadsheets\/d\/([\w-]{20,})/.exec(url.pathname)?.[1];
	if (!id) return null;
	const out = new URL(`https://docs.google.com/spreadsheets/d/${id}/export`);
	out.searchParams.set("format", "csv");
	if (gid) out.searchParams.set("gid", gid);
	return out.toString();
}

/** Hosts a sheet download may redirect through; anything else (e.g. a login page) means the sheet isn't public. */
export function isSheetDownloadHost(hostname: string): boolean {
	return hostname === "docs.google.com" || hostname.endsWith(".googleusercontent.com");
}

/** "File – Tab" for a list's name, or just the file when the tab has the same name. */
export function listName(file: string, tab: string | null | undefined): string {
	const base = file.replace(/\.(csv|xlsx|txt)$/i, "").trim();
	return !tab || tab.trim().toLowerCase() === base.toLowerCase() ? file : `${file} – ${tab}`;
}

/** The file name Google suggests for the download, without its .csv extension. */
export function sheetNameFromDisposition(header: string | null): string | null {
	if (!header) return null;
	const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
	let name: string | undefined;
	if (encoded) {
		try {
			name = decodeURIComponent(encoded);
		} catch {
			name = undefined;
		}
	}
	name ??= /filename="([^"]+)"/i.exec(header)?.[1];
	const trimmed = name?.replace(/\.csv$/i, "").trim();
	// Google names it "Spreadsheet - Tab"; a tab named like its spreadsheet appears once.
	const same = trimmed && /^(.+) [-–] \1$/i.exec(trimmed);
	const shown = same ? same[1] : trimmed;
	return shown ? shown.slice(0, 200) : null;
}
