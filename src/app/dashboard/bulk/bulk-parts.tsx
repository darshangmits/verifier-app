"use client";

import { ExternalLink, Loader2, X } from "lucide-react";
import { NativeSelect } from "@/components/app/native-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { type ParsedList, contactsFromTable } from "@/lib/csv";
import { duration } from "@/lib/format";
import { sheetUrl as googleSheetUrl } from "@/lib/google-api";
import { PRECHECK_KINDS, type PrecheckKind } from "@/lib/precheck";
import { cn } from "@/lib/utils";

export const MAX = 10_000;
// Checks are spaced out to protect results: at most this many a minute.
const CHECKS_PER_MINUTE = 10;
const PREVIEW_ROWS = 5;
const PREVIEW_COLUMNS = 4;

export const REUSE_CHOICES = [
	{ days: 0, label: "Check everything again" },
	{ days: 7, label: "Last 7 days" },
	{ days: 30, label: "Last 30 days" },
	{ days: 90, label: "Last 90 days" },
];

/** A tab of a sheet picked from Google Drive; results can be written back to it. */
export type DriveSheet = { spreadsheetId: string; sheetId: number; title: string; tab: string; tabs: { sheetId: number; title: string }[] };

/**
 * The first sheet of an Excel workbook that has email addresses; `sheet` is
 * its name when the workbook has more than one. Loaded only when needed.
 */
export async function contactsFromExcel(f: File): Promise<{ list: ParsedList; table: string[][]; sheet: string | null } | null> {
	const { default: readXlsxFile } = await import("read-excel-file/browser");
	const sheets = await readXlsxFile(f);
	for (const { sheet, data } of sheets) {
		const table = data.map((row) => row.map((v) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v))));
		const list = contactsFromTable(table);
		if (list?.contacts.length) return { list, table, sheet: sheets.length > 1 ? sheet : null };
	}
	return null;
}

/** When several columns hold addresses: which one is the email column. */
export function EmailColumnPicker({ list, columns, disabled, onChange }: { list: ParsedList; columns: number[]; disabled: boolean; onChange: (col: number) => void }) {
	return (
		<label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
			<span className="text-muted-foreground">Email column</span>
			<NativeSelect value={list.emailColumnIndex ?? undefined} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
				{columns.map((i) => (
					<option key={i} value={i}>{list.header[i]} ({list.hits[i].toLocaleString("en-US")} addresses)</option>
				))}
			</NativeSelect>
			<span className="text-xs text-muted-foreground">More than one column has addresses; the one with the most was picked.</span>
		</label>
	);
}

/** The first rows as they'll be checked, so a wrong column is obvious before starting. */
export function ListPreview({ list }: { list: ParsedList }) {
	const previewColumns = list.columns.slice(0, PREVIEW_COLUMNS);
	return (
		<div className="mt-3 overflow-x-auto rounded-lg border">
			<table className="w-full text-left text-xs">
				<caption className="border-b px-3 py-1.5 text-left text-muted-foreground">
					First {Math.min(PREVIEW_ROWS, list.contacts.length)} of {list.contacts.length.toLocaleString("en-US")} rows, as they will be checked
				</caption>
				<thead className="bg-muted/50">
					<tr>
						<th className="px-3 py-1.5 font-semibold">{list.emailColumn ?? "Email"}</th>
						{previewColumns.map((c) => <th key={c} className="px-3 py-1.5 font-medium text-muted-foreground">{c}</th>)}
						{list.columns.length > PREVIEW_COLUMNS && (
							<th className="px-3 py-1.5 font-normal text-muted-foreground">+{list.columns.length - PREVIEW_COLUMNS} more</th>
						)}
					</tr>
				</thead>
				<tbody>
					{list.contacts.slice(0, PREVIEW_ROWS).map((c, i) => (
						<tr key={i} className="border-t">
							<td className="px-3 py-1.5 font-medium whitespace-nowrap">{c.email}</td>
							{previewColumns.map((col) => <td key={col} className="max-w-40 truncate px-3 py-1.5 text-muted-foreground">{c.contact[col]}</td>)}
							{list.columns.length > PREVIEW_COLUMNS && <td />}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** For a sheet from Google Drive: which tab, and whether to write results back. */
export function DriveOptions({ drive, importing, writeBack, onWriteBack, onTab }: {
	drive: DriveSheet;
	importing: boolean;
	writeBack: boolean;
	onWriteBack: (v: boolean) => void;
	onTab: (sheetId: number) => void;
}) {
	return (
		<div className="mt-3 grid gap-3 rounded-lg border p-3 text-sm">
			<div className="flex flex-wrap items-center gap-2">
				{drive.tabs.length > 1 && (
					<label className="flex items-center gap-2">
						<span className="text-muted-foreground">Tab</span>
						<NativeSelect value={drive.sheetId} disabled={importing} onChange={(e) => onTab(Number(e.target.value))}>
							{drive.tabs.map((t) => <option key={t.sheetId} value={t.sheetId}>{t.title}</option>)}
						</NativeSelect>
					</label>
				)}
				{importing && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
				<a href={googleSheetUrl(drive.spreadsheetId, drive.sheetId)} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
					Open sheet <ExternalLink className="size-3.5" />
				</a>
			</div>
			<label className="flex items-start gap-3">
				<Checkbox checked={writeBack} onCheckedChange={(v) => onWriteBack(!!v)} className="mt-0.5" />
				<span>
					Write results back to this sheet
					<span className="block text-xs text-muted-foreground">
						Adds “Verification status”, “Verification reason” and “Checked at” columns after your data, filled in as checks finish. Your existing cells aren’t changed.
					</span>
				</span>
			</label>
		</div>
	);
}

/** Import from a public sheet link. */
export function SheetLinkForm({ url, importing, onChange, onSubmit, onCancel }: {
	url: string;
	importing: boolean;
	onChange: (url: string) => void;
	onSubmit: () => void;
	onCancel: () => void;
}) {
	return (
		<form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
			<div className="flex gap-2">
				<Input
					autoFocus
					type="url"
					value={url}
					onChange={(e) => onChange(e.target.value)}
					placeholder="https://docs.google.com/spreadsheets/d/…"
					aria-label="Google Sheets link"
					className="h-9"
					disabled={importing}
				/>
				<Button type="submit" className="h-9" disabled={importing || !url.trim()}>
					{importing ? <><Loader2 className="animate-spin" /> Importing…</> : "Import"}
				</Button>
				<Button type="button" variant="ghost" size="icon-lg" onClick={onCancel} aria-label="Cancel import" disabled={importing}>
					<X />
				</Button>
			</div>
			<p className="text-xs text-muted-foreground">The sheet must be shared as “Anyone with the link can view”. The tab open in your link is imported.</p>
		</form>
	);
}

/** Groups caught before checking; ticked ones are skipped and use no checks. */
export function PrecheckGroups({ flagged, skip, onSkip }: {
	flagged: Partial<Record<PrecheckKind, string[]>>;
	skip: Set<PrecheckKind>;
	onSkip: (kind: PrecheckKind, skipped: boolean) => void;
}) {
	return PRECHECK_KINDS.map(({ kind, label }) => {
		const items = flagged[kind] ?? [];
		const forced = kind === "format";
		return (
			<label key={kind} className={cn("flex items-start gap-3 text-sm", !items.length && "opacity-50")}>
				<Checkbox
					checked={forced || skip.has(kind)}
					disabled={forced || !items.length}
					onCheckedChange={(v) => onSkip(kind, !!v)}
					className="mt-0.5"
				/>
				<span className="min-w-0">
					<b className="tabular-nums">{items.length}</b> {label}
					{items.length > 0 && <span className="block truncate text-xs text-muted-foreground">{items.slice(0, 3).join(", ")}{items.length > 3 ? ", …" : ""}</span>}
				</span>
			</label>
		);
	});
}

/** How many checks this list uses against what's left today, and how long it takes at least. */
export function CheckEstimate({ toCheck, skipped, left }: { toCheck: number; skipped: number; left: number | null }) {
	const fits = left === null || toCheck <= left;
	const pct = left ? Math.min(100, (100 * toCheck) / left) : 100;
	return (
		<div className="mt-2 border-t pt-4">
			<p className="text-sm">
				<b className="tabular-nums">{toCheck.toLocaleString("en-US")}</b> to check
				{skipped > 0 && <>, <b className="tabular-nums">{skipped.toLocaleString("en-US")}</b> skipped</>}
			</p>
			{left !== null && toCheck > 0 && (
				<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
					<div className={cn("h-full rounded-full", fits ? "bg-primary" : "bg-warning")} style={{ width: `${pct}%` }} />
				</div>
			)}
			{left !== null && (
				<p className="mt-1.5 text-xs text-muted-foreground">
					{left.toLocaleString("en-US")} free checks left today.
					{!fits && " The rest wait and continue automatically after midnight."}
				</p>
			)}
			{toCheck > CHECKS_PER_MINUTE && (
				<p className="mt-1 text-xs text-muted-foreground">
					Takes at least {duration(toCheck / CHECKS_PER_MINUTE)}, since checks are spaced out to protect results.
				</p>
			)}
		</div>
	);
}
