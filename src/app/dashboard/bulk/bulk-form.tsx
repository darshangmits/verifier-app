"use client";

import { FileSpreadsheet, FileUp, HardDrive, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useUsage } from "@/components/app/usage-pill";
import { BulkSummary } from "@/components/app/bulk-summary";
import { InlineError } from "@/components/app/feedback";
import { NativeSelect } from "@/components/app/native-select";
import { StepNumber } from "@/components/app/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { type ParsedList, contactsFromTable, emailsFromText, parseCsv } from "@/lib/csv";
import { listName } from "@/lib/google-sheet";
import type { GoogleSheetsClient } from "@/lib/google-oauth";
import { pickSpreadsheet } from "@/lib/google-picker";
import { PRECHECK_KINDS, type PrecheckKind, precheck, suspectedTypoDomains } from "@/lib/precheck";
import { cn } from "@/lib/utils";
import { bulkSummary } from "@/lib/bulk-summary";
import { useIsClient } from "@/lib/format";
import { CheckEstimate, DriveOptions, type DriveSheet, EmailColumnPicker, ListPreview, MAX, PrecheckGroups, REUSE_CHOICES, SheetLinkForm, contactsFromExcel } from "./bulk-parts";

const NOTIFY_KEY = "bulk:notifyEmail";

function savedNotify() {
	try { return localStorage.getItem(NOTIFY_KEY); } catch { return null; }
}

const REUSE_KEY = "bulk:reuseDays";
function savedReuse() {
	try {
		const v = Number(localStorage.getItem(REUSE_KEY));
		return REUSE_CHOICES.some((c) => c.days === v) && localStorage.getItem(REUSE_KEY) !== null ? v : null;
	} catch { return null; }
}

export function BulkForm({ google }: { google: GoogleSheetsClient }) {
	const router = useRouter();
	const usage = useUsage(60_000);
	const [text, setText] = useState("");
	// `table` is the file's cells, kept so a different email column can be chosen.
	const [file, setFile] = useState<{ name: string; list: ParsedList; table?: string[][]; sheet?: boolean; drive?: DriveSheet } | null>(null);
	const [reuseChoice, setReuseChoice] = useState<number | null>(null);
	const [writeBack, setWriteBack] = useState(true);
	const [notifyChoice, setNotifyChoice] = useState<boolean | null>(null);
	const [sheetUrl, setSheetUrl] = useState<string | null>(null);
	const [importing, setImporting] = useState(false);
	const [skip, setSkip] = useState<Set<PrecheckKind>>(new Set(PRECHECK_KINDS.filter((k) => k.skipByDefault).map((k) => k.kind)));
	const [dragging, setDragging] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const input = useRef<HTMLInputElement>(null);

	// The last choice is remembered in this browser.
	const isClient = useIsClient();
	const notifyEmail = notifyChoice ?? !(isClient && savedNotify() === "0");
	function chooseNotify(v: boolean) {
		setNotifyChoice(v);
		try { localStorage.setItem(NOTIFY_KEY, v ? "1" : "0"); } catch {}
	}
	const reuseDays = reuseChoice ?? (isClient ? savedReuse() : null) ?? 30;
	function chooseReuse(days: number) {
		setReuseChoice(days);
		try { localStorage.setItem(REUSE_KEY, String(days)); } catch {}
	}
	function chooseEmailColumn(col: number) {
		setFile((f) => {
			const list = f?.table ? contactsFromTable(f.table, col) : null;
			return f && list ? { ...f, list } : f;
		});
	}

	const list = useMemo(() => file?.list ?? emailsFromText(text), [file, text]);
	// Columns that could be the email column, and the other columns shown in the preview.
	const emailColumns = file?.table ? list.hits.flatMap((n, i) => (n ? [i] : [])) : [];
	// Suspected typo domains that can't receive email, as the server will decide.
	// Until it answers, every suspected typo is shown.
	const [noMail, setNoMail] = useState<{ list: ParsedList; domains: Set<string> } | null>(null);
	useEffect(() => {
		const domains = [...suspectedTypoDomains(list.contacts.map((c) => c.email))].slice(0, 200);
		if (!domains.length) return;
		let current = true;
		fetch("/api/precheck", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ domains }) })
			.then((res) => (res.ok ? res.json() : null))
			.then((data: { noMail?: string[] } | null) => {
				if (current && data?.noMail) setNoMail({ list, domains: new Set(data.noMail) });
			})
			.catch(() => {});
		return () => { current = false; };
	}, [list]);
	const confirmed = noMail?.list === list ? noMail.domains : null;
	const flagged = useMemo(() => {
		const groups: Partial<Record<PrecheckKind, string[]>> = {};
		const seen = new Set<string>();
		for (const c of list.contacts) {
			const key = c.email.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			const f = precheck(c.email, confirmed ? (domain) => confirmed.has(domain) : undefined);
			if (f) (groups[f.kind] ??= []).push(c.email);
		}
		return groups;
	}, [list, confirmed]);
	const skipped = PRECHECK_KINDS.reduce((n, k) => n + (skip.has(k.kind) || k.kind === "format" ? flagged[k.kind]?.length ?? 0 : 0), 0);
	const toCheck = list.contacts.length - list.duplicates - skipped;
	const summary = bulkSummary({ queued: toCheck, duplicate: list.duplicates, skipped });
	const left = usage ? Math.max(0, usage.cap - usage.used) : null;

	async function loadFile(f: File | undefined) {
		if (!f) return;
		setError(null);
		if (/\.xls$/i.test(f.name)) return setError(`${f.name} is an old Excel file. Open it in Excel and save it as .xlsx or .csv, then upload that.`);
		try {
			if (/\.xlsx$/i.test(f.name)) {
				const excel = await contactsFromExcel(f);
				if (!excel) return setError(`No email addresses found in ${f.name}.`);
				return setFile({ name: listName(f.name, excel.sheet), list: excel.list, table: excel.table });
			}
			const content = await f.text();
			const table = parseCsv(content);
			const fromTable = contactsFromTable(table);
			const parsed = fromTable ?? emailsFromText(content);
			if (!parsed.contacts.length) return setError(`No email addresses found in ${f.name}.`);
			setFile({ name: f.name, list: parsed, table: fromTable ? table : undefined });
		} catch {
			setError(`Could not read ${f.name}. Please select the file again.`);
		}
	}

	async function loadSheet() {
		if (importing || !sheetUrl?.trim()) return;
		setImporting(true);
		setError(null);
		try {
			const res = await fetch("/api/import/sheet", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ url: sheetUrl }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || typeof body?.csv !== "string") {
				return setError(typeof body?.error === "string" ? body.error : "Could not import the sheet. Please try again.");
			}
			const name = typeof body.name === "string" && body.name ? body.name : "Google Sheet";
			const table = parseCsv(body.csv);
			const fromTable = contactsFromTable(table);
			const parsed = fromTable ?? emailsFromText(body.csv);
			if (!parsed.contacts.length) return setError(`No email addresses found in “${name}”. If the emails are on another tab, open that tab and copy its link.`);
			setFile({ name, list: parsed, table: fromTable ? table : undefined, sheet: true });
			setSheetUrl(null);
		} catch {
			setError("Could not reach the server. Check your connection and try again.");
		} finally {
			setImporting(false);
		}
	}

	async function importDrive(spreadsheetId: string, sheetId?: number) {
		setImporting(true);
		setError(null);
		try {
			const res = await fetch("/api/import/google-sheet", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ spreadsheetId, sheetId }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || !Array.isArray(body?.rows)) {
				return setError(typeof body?.error === "string" ? body.error : "Could not read the sheet. Please try again.");
			}
			const drive: DriveSheet = { spreadsheetId, sheetId: body.sheetId, title: body.title, tab: body.tab, tabs: body.tabs };
			const parsed = contactsFromTable(body.rows);
			// Kept even when empty, so another tab can be chosen.
			setFile({ name: listName(drive.title, drive.tab), list: parsed ?? emailsFromText(""), table: parsed ? body.rows : undefined, sheet: true, drive });
			if (!parsed?.contacts.length) setError(`No email addresses found in “${drive.tab}”.${drive.tabs.length > 1 ? " Choose another tab below." : ""}`);
		} catch {
			setError("Could not reach the server. Check your connection and try again.");
		} finally {
			setImporting(false);
		}
	}

	async function pickFromDrive() {
		if (!google.available || importing) return;
		setError(null);
		setImporting(true);
		try {
			const res = await fetch("/api/google/token", { method: "POST" });
			const body = await res.json().catch(() => null);
			if (res.status === 409) {
				// A full page load: the connect route redirects to Google's consent screen.
				// eslint-disable-next-line @next/next/no-location-assign-relative-destination
				window.location.assign("/api/google/connect?returnTo=/dashboard/bulk");
				return;
			}
			if (!res.ok || typeof body?.accessToken !== "string") {
				return setError(typeof body?.error === "string" ? body.error : "Couldn't reach Google. Please try again.");
			}
			const picked = await pickSpreadsheet({ accessToken: body.accessToken, pickerKey: google.pickerKey, appId: google.appId });
			if (picked) await importDrive(picked.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Couldn't open Google Drive. Please try again.");
		} finally {
			setImporting(false);
		}
	}

	async function start() {
		if (pending) return;
		if (!list.contacts.length) return setError("Add at least one email address first.");
		if (list.contacts.length > MAX) return setError(`That's ${list.contacts.length.toLocaleString("en-US")} addresses. Split it into lists of up to ${MAX.toLocaleString("en-US")}.`);
		setPending(true);
		setError(null);
		try {
			const res = await fetch("/api/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: file?.name ?? `Pasted list (${list.contacts.length})`,
					columns: list.columns,
					contacts: list.contacts,
					skipKinds: [...skip],
					notifyEmail,
					reuseDays,
					sheet: file?.drive && writeBack && list.emailColumnIndex !== null ? {
						spreadsheetId: file.drive.spreadsheetId,
						sheetId: file.drive.sheetId,
						title: file.drive.title,
						tab: file.drive.tab,
						emailColumn: list.emailColumnIndex,
						headerRow: list.headerRow,
						width: list.width,
					} : undefined,
				}),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok) {
				return setError(typeof body?.error === "string" ? body.error : "Could not start the check. Please try again.");
			}
			if (typeof body?.id !== "string" || !body.id) {
				return setError("The server returned an unexpected response. Check History before trying again.");
			}
			router.push(`/dashboard/jobs/${body.id}`);
		} catch {
			setError("Could not confirm whether the check started. Check your connection and History before trying again.");
		} finally {
			setPending(false);
		}
	}

	return (
		<div className="grid gap-4 lg:grid-cols-5">
			<Card className="lg:col-span-3">
				<CardHeader>
					<CardTitle className="flex items-center gap-2"><StepNumber n={1} className="size-6 text-xs" /> Your list</CardTitle>
					<CardDescription>From a CSV, Excel file or Google Sheet, the email column is found automatically (you can change it); other columns (name, company…) stay with each contact.</CardDescription>
				</CardHeader>
				<CardContent>
					<div
						onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
						onDragLeave={() => setDragging(false)}
						onDrop={(e) => { e.preventDefault(); setDragging(false); void loadFile(e.dataTransfer.files[0]); }}
						className={cn("rounded-xl border-2 border-dashed p-1 transition-colors", dragging ? "border-primary bg-primary/5" : "border-transparent")}
					>
						{file ? (
							<div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4">
								{file.sheet ? <FileSpreadsheet className="mt-0.5 size-5 text-muted-foreground" /> : <FileUp className="mt-0.5 size-5 text-muted-foreground" />}
								<div className="min-w-0 flex-1 text-sm">
									<div className="truncate font-medium">{file.name}</div>
									<div className="text-muted-foreground">
										{file.list.contacts.length.toLocaleString("en-US")} contacts
										{file.list.emailColumn && emailColumns.length < 2 && <> · email column “{file.list.emailColumn}”</>}
										{file.list.columns.length > 0 && <> · keeping {file.list.columns.join(", ")}</>}
										{file.list.duplicates > 0 && <> · {file.list.duplicates} duplicates will be marked and skipped</>}
										{file.list.blank > 0 && <> · {file.list.blank} rows without an email ignored</>}
									</div>
								</div>
								<Button variant="ghost" size="icon-sm" onClick={() => setFile(null)} aria-label="Remove file" disabled={importing}>
									<X />
								</Button>
							</div>
						) : (
							<Textarea
								value={text}
								onChange={(e) => setText(e.target.value)}
								placeholder={"first@example.com\nsecond@example.com\n\n…or drop a CSV or Excel file here"}
								className="min-h-48 font-mono text-sm"
								aria-label="Email addresses"
							/>
						)}
					</div>
					{file && emailColumns.length > 1 && file.list.emailColumnIndex !== null && (
						<EmailColumnPicker list={file.list} columns={emailColumns} disabled={importing} onChange={chooseEmailColumn} />
					)}
					{file && file.list.contacts.length > 0 && (
						<ListPreview list={file.list} />
					)}
					<div className="mt-3 flex flex-wrap items-center gap-3">
						<input ref={input} type="file" accept=".csv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ""; }} />
						{!file && (
							<Button variant="outline" className="h-9" onClick={() => input.current?.click()}>
								<FileUp /> Upload CSV or Excel
							</Button>
						)}
						{!file && google.available && (
							google.connected ? (
								<Button variant="outline" className="h-9" onClick={() => void pickFromDrive()} disabled={importing}>
									{importing ? <Loader2 className="animate-spin" /> : <HardDrive />} Choose from Google Drive
								</Button>
							) : (
								<Button variant="outline" className="h-9" render={<a href="/api/google/connect?returnTo=/dashboard/bulk" />}>
									<HardDrive /> Connect Google Sheets
								</Button>
							)
						)}
						{!file && sheetUrl === null && (
							<Button variant="outline" className="h-9" onClick={() => { setSheetUrl(""); setError(null); }}>
								<FileSpreadsheet /> Paste sheet link
							</Button>
						)}
						{!file && list.contacts.length > 0 && (
							<span className="text-sm text-muted-foreground">{list.contacts.length.toLocaleString("en-US")} addresses found</span>
						)}
						{!file && !text.trim() && (
							<a href="/sample-contacts.csv" download className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
								No list? Get a sample CSV
							</a>
						)}
					</div>
					{file?.drive && (
						<DriveOptions
							drive={file.drive}
							importing={importing}
							writeBack={writeBack}
							onWriteBack={setWriteBack}
							onTab={(sheetId) => void importDrive(file.drive!.spreadsheetId, sheetId)}
						/>
					)}
					{!file && sheetUrl !== null && (
						<SheetLinkForm url={sheetUrl} importing={importing} onChange={setSheetUrl} onSubmit={() => void loadSheet()} onCancel={() => setSheetUrl(null)} />
					)}
				</CardContent>
			</Card>

			<Card className="lg:col-span-2">
				<CardHeader>
					<CardTitle className="flex items-center gap-2"><StepNumber n={2} className="size-6 text-xs" /> Before checking</CardTitle>
					<CardDescription>Ticked groups are skipped, so they don’t use any of your free checks.</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-3">
					<BulkSummary summary={summary} preview />
					<p className="text-xs text-muted-foreground">Only the first occurrence of each email is checked. Duplicate rows stay in your results and use no checks.</p>
					<PrecheckGroups
						flagged={flagged}
						skip={skip}
						onSkip={(kind, v) => setSkip((s) => { const n = new Set(s); if (v) n.add(kind); else n.delete(kind); return n; })}
					/>
					<CheckEstimate toCheck={toCheck} skipped={skipped} left={left} />
					<label className="grid gap-1.5 text-sm">
						<span>Reuse my earlier results</span>
						<NativeSelect value={reuseDays} onChange={(e) => chooseReuse(Number(e.target.value))}>
							{REUSE_CHOICES.map((c) => <option key={c.days} value={c.days}>{c.label}</option>)}
						</NativeSelect>
						<span className="text-xs text-muted-foreground">
							{reuseDays
								? `Addresses you found safe, risky or invalid in the last ${reuseDays} days get that result again and use no checks. Unknown results are always checked again.`
								: "Every address is checked again, even if you checked it recently."}
						</span>
					</label>
					<label className="flex items-start gap-3 text-sm">
						<Checkbox checked={notifyEmail} onCheckedChange={(v) => chooseNotify(!!v)} className="mt-0.5" />
						<span>
							Email me when it&apos;s done
							<span className="block text-xs text-muted-foreground">You can close this page. We&apos;ll email a summary with a link to your results (not sent for lists that finish within two minutes).</span>
						</span>
					</label>
					{error && <InlineError>{error}</InlineError>}
					<Button className="h-10" onClick={start} disabled={pending || !list.contacts.length}>
						{pending ? <><Loader2 className="animate-spin" /> Starting…</> : "Start bulk check"}
					</Button>
				</CardContent>
			</Card>
		</div>
	);
}
