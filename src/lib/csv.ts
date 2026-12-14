import { EMAIL_RE, cleanEmail } from "@/lib/precheck";

/** Minimal RFC 4180 parser; the delimiter (comma, semicolon or tab) is guessed from the first line. */
export function parseCsv(text: string): string[][] {
	text = text.replace(/^﻿/, "");
	const first = text.split(/\r?\n/, 1)[0] ?? "";
	const delim = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
	const rows: string[][] = [];
	let row: string[] = [];
	let f = "";
	let q = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (q) {
			if (c === '"') {
				if (text[i + 1] === '"') { f += '"'; i++; } else q = false;
			} else f += c;
		} else if (c === '"') q = true;
		else if (c === delim) { row.push(f); f = ""; }
		else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(f); f = "";
			if (row.some((v) => v.trim())) rows.push(row);
			row = [];
		} else f += c;
	}
	row.push(f);
	if (row.some((v) => v.trim())) rows.push(row);
	return rows;
}

export type ParsedList = {
	columns: string[];
	/** `row` is the contact's 0-based row in the table it came from. */
	contacts: { email: string; contact: Record<string, string>; row?: number }[];
	emailColumn: string | null;
	/** 0-based position of the email column and header row in the table. */
	emailColumnIndex: number | null;
	headerRow: number | null;
	/** Number of columns the table uses. */
	width: number;
	/** Every column's name, in table order (the email column included). */
	header: string[];
	/** Valid-looking addresses in each column, so another email column can be offered. */
	hits: number[];
	blank: number;
	duplicates: number;
};

/**
 * Reads contacts from a CSV: the email column is the one with the most
 * valid-looking addresses; other non-empty columns stay with each contact.
 */
export function contactsFromCsv(text: string): ParsedList | null {
	return contactsFromTable(parseCsv(text));
}

/**
 * Same as contactsFromCsv, for rows of cells (e.g. a Google Sheet tab). Empty rows are skipped.
 * `emailColumn` picks the email column instead of guessing, when it has any addresses.
 */
export function contactsFromTable(table: string[][], emailColumn?: number): ParsedList | null {
	const first = table.findIndex((r) => r.some((v) => v.trim()));
	if (first < 0) return null;
	const width = Math.max(...table.map((r) => r.length));
	const hits = Array.from({ length: width }, (_, c) => table.filter((r) => EMAIL_RE.test(cleanEmail(r[c] ?? ""))).length);
	const col = emailColumn !== undefined && hits[emailColumn] ? emailColumn : hits.indexOf(Math.max(...hits));
	if (!hits[col]) return null;
	const hasHeader = !EMAIL_RE.test(cleanEmail(table[first][col] ?? ""));
	const header = hasHeader ? table[first].map((h, i) => h.trim() || `Column ${i + 1}`) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
	while (header.length < width) header.push(`Column ${header.length + 1}`);
	const seen = new Set<string>();
	const contacts: ParsedList["contacts"] = [];
	let blank = 0;
	let duplicates = 0;
	for (let row = hasHeader ? first + 1 : first; row < table.length; row++) {
		const r = table[row];
		const email = cleanEmail(r[col] ?? "");
		if (!email) {
			if (r.some((v) => v.trim())) blank++;
			continue;
		}
		const k = email.toLowerCase();
		if (seen.has(k)) duplicates++;
		else seen.add(k);
		const contact: Record<string, string> = {};
		header.forEach((h, i) => { if (i !== col) contact[h] = (r[i] ?? "").trim(); });
		contacts.push({ email, contact, row });
	}
	const columns = header.filter((_, i) => i !== col).filter((c) => contacts.some((x) => x.contact[c]));
	return { columns, contacts, emailColumn: header[col], emailColumnIndex: col, headerRow: hasHeader ? first : null, width, blank, duplicates, header, hits };
}

/** Keeps uploaded occurrences in order; duplicate rows are retained for results. */
export function emailsFromText(text: string): ParsedList {
	const seen = new Set<string>();
	const contacts: ParsedList["contacts"] = [];
	let duplicates = 0;
	for (const m of text.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) {
		const email = cleanEmail(m);
		const k = email.toLowerCase();
		if (seen.has(k)) duplicates++;
		else seen.add(k);
		contacts.push({ email, contact: {} });
	}
	return { columns: [], contacts, emailColumn: null, emailColumnIndex: null, headerRow: null, width: 0, blank: 0, duplicates, header: [], hits: [] };
}
