// What the dispatcher writes back to a Google Sheet, and where. Pure, so it is
// shared by the dispatcher and the tests.
import type { Reachable, TaskStatus } from "@/db/app-schema";
import { cleanEmail } from "./precheck";
import { type RowStatus, reasonFor, rowStatus } from "./results";

export const RESULT_HEADERS = ["Verification status", "Verification reason", "Checked at"];

const LABELS: Record<RowStatus, string> = {
	safe: "Safe",
	risky: "Risky",
	invalid: "Invalid",
	unknown: "Unknown",
	queued: "Waiting",
	running: "Checking",
	skipped: "Skipped",
	duplicate: "Duplicate",
	failed: "Failed",
	cancelled: "Stopped",
};

/** Status cell colours, as conditional formatting on the status column. */
export const STATUS_COLOURS: [string, { red: number; green: number; blue: number }][] = [
	["Safe", { red: 0.85, green: 0.94, blue: 0.86 }],
	["Risky", { red: 1, green: 0.95, blue: 0.8 }],
	["Invalid", { red: 0.98, green: 0.86, blue: 0.86 }],
];

export type SyncTask = {
	id: number;
	email: string;
	sourceRow: number | null;
	status: TaskStatus;
	reachable: Reachable | null;
	result: unknown;
	skipReason: string | null;
	finishedAt: Date | null;
};

/** Status, reason and time for one row, in the order of RESULT_HEADERS. */
export function resultCells(t: SyncTask, timeZone: string): string[] {
	const status = rowStatus(t.status, t.reachable);
	return [LABELS[status], reasonFor(status, t.result, t.skipReason), t.finishedAt ? formatTime(t.finishedAt, timeZone) : ""];
}

/** "2026-09-29 14:05" in the app's time zone. */
export function formatTime(d: Date, timeZone: string) {
	const p = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
			.formatToParts(d)
			.map((x) => [x.type, x.value]),
	);
	return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const key = (s: string) => cleanEmail(s).toLowerCase();

/**
 * Which sheet row each task's result goes to. A row is used where the task's
 * email still is; if rows were inserted, deleted or sorted since import, the
 * result follows its email to a row not already taken. Tasks whose email is
 * no longer in the sheet are counted as missing.
 */
export function placeRows(tasks: Pick<SyncTask, "id" | "email" | "sourceRow">[], emailCells: string[]) {
	const rows = new Map<number, number>();
	const used = new Set<number>();
	for (const t of tasks) {
		if (t.sourceRow !== null && key(emailCells[t.sourceRow] ?? "") === key(t.email) && !used.has(t.sourceRow)) {
			rows.set(t.id, t.sourceRow);
			used.add(t.sourceRow);
		}
	}
	const byEmail = new Map<string, number[]>();
	emailCells.forEach((v, i) => {
		const k = key(v);
		if (k) byEmail.set(k, [...(byEmail.get(k) ?? []), i]);
	});
	let missing = 0;
	for (const t of tasks) {
		if (rows.has(t.id)) continue;
		const row = byEmail.get(key(t.email))?.find((r) => !used.has(r));
		if (row === undefined) missing++;
		else {
			rows.set(t.id, row);
			used.add(row);
		}
	}
	return { rows, missing };
}

/**
 * The first result column. Uses our header if the sheet has it, wherever the
 * user moved it; otherwise the first free column after the data.
 */
export function resultColumn(header: string[] | null, stored: number | null, width: number): { column: number; writeHeader: boolean } {
	if (header) {
		const found = header.findIndex((h) => h.trim() === RESULT_HEADERS[0]);
		if (found >= 0) return { column: found, writeHeader: false };
		return { column: Math.max(width, header.length), writeHeader: true };
	}
	return { column: stored ?? width, writeHeader: false };
}
