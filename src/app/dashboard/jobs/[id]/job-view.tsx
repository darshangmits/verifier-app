"use client";

import { Bell, BellRing, ClipboardCopy, Pause, Play, RotateCcw, Square } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BulkSummary } from "@/components/app/bulk-summary";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { copyText } from "@/components/app/copy-button";
import { Notice } from "@/components/app/feedback";
import { JobBreakdown } from "@/components/app/job-breakdown";
import { PageHeader } from "@/components/app/page-header";
import { ShareButton } from "@/components/app/share-button";
import { SummaryBar } from "@/components/app/status";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { bulkSummary } from "@/lib/bulk-summary";
import { useIsClient } from "@/lib/format";
import { RETRY_LATER_REASONS, type RowStatus } from "@/lib/results";
import { cn } from "@/lib/utils";
import { DownloadMenu, RecheckMenu } from "./job-actions";
import { FILTERS, PAGE, type Progress, RECHECK_CHOICES, type RecheckChoice, type Row, SheetLine, notificationPermission, statusLine } from "./job-helpers";
import { FilterBar, ResultsTable, type Sort, useResultColumns } from "./results-table";

/**
 * A list's results. With `share`, it's the read-only view behind a share link:
 * data comes from the share API and the owner's controls are hidden.
 */
export function JobView({ jobId, name, kind, columns, createdAt, share }: {
	jobId: string; name: string; kind: string; columns: string[]; createdAt: string; share?: { token: string };
}) {
	const owner = !share;
	const apiBase = share ? `/api/share/${share.token}` : `/api/jobs/${jobId}`;
	const [rows, setRows] = useState<Map<number, Row>>(new Map());
	const [progress, setProgress] = useState<Progress | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [filter, setFilter] = useState<RowStatus | "all">("all");
	const [query, setQuery] = useState("");
	const searchBox = useRef<HTMLInputElement>(null);
	const [sort, setSort] = useState<Sort>({ key: "#", dir: 1 });
	const [page, setPage] = useState(0);
	const [open, setOpen] = useState<Set<number>>(new Set());
	const [confirm, setConfirm] = useState<null | "cancel" | "recheck">(null);
	const [recheckWhat, setRecheckWhat] = useState<RecheckChoice>(RECHECK_CHOICES[0]);
	const [busy, setBusy] = useState(false);
	const [pollKey, setPollKey] = useState(0);
	// Re-read after asking, since the browser keeps the answer itself.
	const [, setAsked] = useState(0);
	const isClient = useIsClient();
	const permission = isClient ? notificationPermission() : null;
	const since = useRef<string | null>(null);

	// The sheet is updated up to half a minute after the last check; keep its status line current until then.
	const sheetBehind = !!progress?.job.sheet && !progress.job.sheet.error && !!progress.job.finishedAt
		&& (!progress.job.sheetSyncedAt || progress.job.sheetSyncedAt < progress.job.finishedAt);
	useEffect(() => {
		if (!sheetBehind) return;
		const timer = setTimeout(async () => {
			const res = await fetch(apiBase).catch(() => null);
			if (res?.ok) setProgress(await res.json());
		}, 10_000);
		return () => clearTimeout(timer);
	}, [sheetBehind, progress, apiBase]);

	// Fetch counts and changed rows in the same polling cycle.
	const poll = useCallback(async (full = false, signal?: AbortSignal) => {
		const rowsUrl = `${apiBase}/tasks${!full && since.current ? `?since=${encodeURIComponent(since.current)}` : ""}`;
		const [pr, rr] = await Promise.all([fetch(apiBase, { signal, cache: "no-store" }), fetch(rowsUrl, { signal, cache: "no-store" })]);
		if (!pr.ok || !rr.ok) return null;
		const p: Progress = await pr.json();
		const body: { now: string; rows: Row[] } = await rr.json();
		if (signal?.aborted) return null;
		// Step back a little so rows updated during the request aren't missed.
		since.current = new Date(new Date(body.now).getTime() - 5000).toISOString();
		setRows((prev) => {
			const next = full ? new Map<number, Row>() : new Map(prev);
			for (const row of body.rows) next.set(row.id, row);
			return next;
		});
		setProgress(p);
		setLoaded(true);
		return p;
	}, [apiBase]);

	// Poll while work is pending; slower when the tab is hidden.
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout>;
		let alive = true;
		const controller = new AbortController();
		let tick = 0;
		const run = async () => {
			const p = await poll(tick === 0 || tick % 10 === 0, controller.signal).catch(() => null);
			tick++;
			if (!alive) return;
			const pending = !p || ["queued", "running", "paused"].includes(p.job.status) || (p.counts.queued ?? 0) + (p.counts.running ?? 0) > 0;
			if (pending) timer = setTimeout(run, document.hidden ? 15_000 : 3000);
			else {
				// Fetch the final table again: progress may have finished during the row query.
				const final = await poll(true, controller.signal).catch(() => null);
				if (!alive) return;
				if (!final || ["queued", "running", "paused"].includes(final.job.status) || (final.counts.running ?? 0) > 0) timer = setTimeout(run, 3000);
				else window.dispatchEvent(new Event("usage:changed"));
			}
		};
		void run();
		return () => { alive = false; controller.abort(); clearTimeout(timer); };
	}, [poll, pollKey]);

	const all = useMemo(() => [...rows.values()].sort((a, b) => a.idx - b.idx), [rows]);
	const counts = progress?.counts ?? {};
	const summary = bulkSummary(counts);
	const pending = (counts.queued ?? 0) + (counts.running ?? 0);
	const finished = !!progress && progress.job.status === "done" && !pending;

	// The tab shows progress, so the list can be followed from another tab.
	useEffect(() => {
		if (!progress) return;
		const original = document.title;
		const total = progress.job.total || 1;
		if (pending && progress.job.status !== "cancelled") {
			const pct = Math.min(99, Math.floor((100 * (total - pending)) / total));
			document.title = `(${pct}%) ${progress.job.status === "paused" ? "Paused · " : ""}${name}`;
		} else if (finished) document.title = `✓ Done · ${name}`;
		return () => { document.title = original; };
	}, [progress, pending, finished, name]);

	// A browser alert when the list finishes while this page is open in the background.
	const sawPending = useRef(false);
	useEffect(() => {
		if (pending) sawPending.current = true;
		if (!finished || !sawPending.current) return;
		sawPending.current = false;
		if (notificationPermission() !== "granted" || !document.hidden) return;
		const c = progress?.counts ?? {};
		try {
			const n = new Notification(`List finished: ${name}`, {
				body: `${c.safe ?? 0} safe, ${c.risky ?? 0} risky, ${c.invalid ?? 0} invalid, ${c.unknown ?? 0} unknown.`,
				tag: `job-${jobId}`,
			});
			n.onclick = () => { window.focus(); n.close(); };
		} catch {
			// Some mobile browsers only allow notifications from a service worker.
		}
	}, [pending, finished, name, jobId, progress]);

	async function askToNotify() {
		try {
			await Notification.requestPermission();
		} catch {}
		setAsked((n) => n + 1);
		if (notificationPermission() === "granted") toast.success("We'll alert you here when the list finishes, if this tab is still open.");
		else toast.error("Alerts are blocked for this site. Allow notifications in your browser's site settings to use them.");
	}

	const columnsDef = useResultColumns(columns);

	const visible = useMemo(() => {
		const q = query.trim().toLowerCase();
		let list = all.filter((r) => filter === "all" || r.status === filter);
		if (q) list = list.filter((r) => [r.email, r.reason, r.status, r.next ?? "", r.mailServer ?? "", ...Object.values(r.contact)].some((v) => v.toLowerCase().includes(q)));
		const col = columnsDef.find((c) => c.key === sort.key) ?? columnsDef[0];
		return list.slice().sort((a, b) => {
			const x = col.sortValue(a), y = col.sortValue(b);
			if (x === y) return a.idx - b.idx;
			if (x === null || x === "") return 1;
			if (y === null || y === "") return -1;
			return (x < y ? -1 : 1) * sort.dir;
		});
	}, [all, filter, query, sort, columnsDef]);

	const pages = Math.max(1, Math.ceil(visible.length / PAGE));
	const pageRows = visible.slice(page * PAGE, page * PAGE + PAGE);

	async function act(action: "cancel" | "recheck" | "pause" | "resume") {
		if (busy) return;
		setBusy(true);
		try {
			const r = await fetch(`/api/jobs/${jobId}/${action}`, action === "recheck"
				? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ results: recheckWhat.results }) }
				: { method: "POST" });
			const body = await r.json().catch(() => null);
			if (!r.ok) {
				return toast.error(typeof body?.error === "string" ? body.error : "Could not update the job. Please try again.");
			}
			if (action === "pause" || action === "resume") {
				if (!["paused", "queued", "running"].includes(body?.status)) return toast.error("Refresh the results to confirm the change.");
				toast.success(action === "pause" ? "Paused. Checks already in progress will save their results." : "Resumed from your saved progress.");
			} else {
				const count = action === "cancel" ? body?.cancelled : body?.requeued;
				if (!Number.isInteger(count) || count < 0) return toast.error("Refresh the results to confirm the change.");
				toast.success(action === "cancel" ? "Stopped. Completed results are saved." : `${count} addresses queued again.`);
			}
			setConfirm(null);
		} catch {
			toast.error("Could not confirm the change. Check your connection and refresh the results before trying again.");
		} finally {
			setBusy(false);
			// The server may have applied the change even if its response was lost.
			setPollKey((k) => k + 1);
		}
	}

	const unknown = counts.unknown ?? 0;
	const usableEmails = useMemo(() => all.filter((r) => r.status === "safe" || r.status === "risky").map((r) => r.email), [all]);
	const recheckCount = (c: RecheckChoice) => c.results.reduce((n, r) => n + (counts[r] ?? 0), 0);
	const askRecheck = (c: RecheckChoice) => { setRecheckWhat(c); setConfirm("recheck"); };
	// Unknown only because the mail server couldn't be reached or didn't answer in time.
	const noResponse = useMemo(() => all.filter((r) => r.status === "unknown" && RETRY_LATER_REASONS.includes(r.reason)).length, [all]);
	const canRecheck = owner && !pending && progress?.job.status === "done" && RECHECK_CHOICES.some((c) => recheckCount(c) > 0);
	const paused = progress?.job.status === "paused";
	const stopped = progress?.job.status === "cancelled";
	const active = progress?.job.status === "queued" || progress?.job.status === "running";
	// Checking can't go on until the server reaches mail servers again; say so instead of estimating.
	const blocked = !!pending && !paused && !stopped && !!progress?.checker.online && !!progress.checker.mailBlocked;
	const line = statusLine(progress, { paused, stopped, blocked });
	const total = progress?.job.total ?? 0;
	const progressPct = total && pending ? Math.min(99, Math.floor((100 * (total - pending)) / total)) : null;

	const filterChoices = (["all", ...FILTERS] as const).filter((f) => f === "all" || counts[f] || filter === f);
	const toggleOpen = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
	const pickFilter = (f: RowStatus | "all") => { setFilter(f); setPage(0); };

	// Keyboard: "/" jumps to search, 1–9 pick a filter (in the order shown), Esc leaves search.
	const choiceKeys = filterChoices.join(",");
	useEffect(() => {
		const choices = choiceKeys.split(",") as (RowStatus | "all")[];
		function onKey(e: KeyboardEvent) {
			if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
			const target = e.target as HTMLElement | null;
			if (target === searchBox.current && e.key === "Escape") {
				setQuery("");
				setPage(0);
				searchBox.current?.blur();
				return;
			}
			if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
			if (document.querySelector('[role="dialog"], [role="menu"]')) return;
			if (e.key === "/") {
				e.preventDefault();
				searchBox.current?.focus();
				searchBox.current?.select();
			} else if (/^[1-9]$/.test(e.key)) {
				const f = choices[Number(e.key) - 1];
				if (f) { setFilter(f); setPage(0); }
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [choiceKeys]);

	const reusedNote = !!progress?.reused && (
		<span className="text-muted-foreground"> {progress.reused.toLocaleString("en-US")} {progress.reused === 1 ? "result was" : "results were"} reused from your earlier checks, using no checks.</span>
	);

	return (
		<>
			<PageHeader
				title={name}
				description={<>{kind === "single" ? "Single check" : `${total.toLocaleString("en-US")} addresses`} · started <LocalTime value={createdAt} />{share && " · shared with you, read-only"}</>}
				extra={owner && progress?.job.sheet && <SheetLine sheet={progress.job.sheet} syncedAt={progress.job.sheetSyncedAt} />}
				actions={<>
					{canRecheck && <RecheckMenu count={recheckCount} onPick={askRecheck} />}
					{owner && (active || paused) && !!pending && permission === "default" && (
						<Button variant="outline" className="h-9" onClick={() => void askToNotify()}><Bell /> Alert me when done</Button>
					)}
					{owner && (active || paused) && !!pending && permission === "granted" && (
						<span className="inline-flex h-9 items-center gap-1.5 px-1 text-sm text-muted-foreground" title="You'll get a browser alert when this list finishes, while this tab is open.">
							<BellRing className="size-4" /> Alert on
						</span>
					)}
					{owner && active && !!pending && (
						<Button variant="outline" className="h-9" disabled={busy} onClick={() => void act("pause")}><Pause /> Pause</Button>
					)}
					{owner && paused && (
						<Button variant="outline" className="h-9" disabled={busy} onClick={() => void act("resume")}><Play /> Resume</Button>
					)}
					{owner && (active || paused) && !!pending && (
						<Button variant="outline" className="h-9" disabled={busy} onClick={() => setConfirm("cancel")}>
							<Square /> Stop
						</Button>
					)}
					{owner && <ShareButton jobId={jobId} name={name} token={progress?.job.shareToken ?? null} onChange={() => setPollKey((k) => k + 1)} />}
					{owner && stopped && <Button variant="outline" className="h-9" render={<Link href="/dashboard/bulk" />}>New verification</Button>}
					{usableEmails.length > 0 && (
						<Button
							variant="outline"
							className="h-9"
							title="Copy the safe and risky addresses, one per line"
							onClick={() => void copyText(usableEmails.join("\n"), `Copied ${usableEmails.length.toLocaleString("en-US")} usable ${usableEmails.length === 1 ? "address" : "addresses"}.`)}
						>
							<ClipboardCopy /> Copy usable <span className="text-muted-foreground tabular-nums">{usableEmails.length.toLocaleString("en-US")}</span>
						</Button>
					)}
					<DownloadMenu apiBase={apiBase} counts={counts} total={total} />
				</>}
			/>

			<Card>
				<CardContent>
					{blocked ? (
						<Notice tone="warning" live className="mb-4">{line}{reusedNote}</Notice>
					) : (
						<p className="mb-4 text-sm" aria-live="polite">{line}{reusedNote}</p>
					)}
					{progressPct !== null && !stopped && (
						<div
							className="mb-4 h-1.5 overflow-hidden rounded-full bg-muted"
							role="progressbar"
							aria-label="Checked so far"
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={progressPct}
						>
							<div className={cn("h-full rounded-full transition-[width] duration-500", paused || blocked ? "bg-warning" : "bg-primary")} style={{ width: `${progressPct}%` }} />
						</div>
					)}
					<BulkSummary summary={summary} />
					<SummaryBar counts={counts} className="mt-5" />
					{canRecheck && unknown > 0 && noResponse > 0 && (
						<Notice className="mt-4">
							<div className="flex flex-wrap items-center gap-3">
								<p className="min-w-0 flex-1 basis-72">
									<span className="font-medium">{noResponse.toLocaleString("en-US")} {noResponse === 1 ? "address" : "addresses"} couldn&apos;t be checked</span>{" "}
									because {noResponse === 1 ? "its mail server" : "their mail servers"} didn&apos;t respond. This is usually temporary; re-check them in an hour or more.
								</p>
								<Button variant="outline" className="h-9" onClick={() => askRecheck(RECHECK_CHOICES[0])}>
									<RotateCcw /> Re-check {unknown.toLocaleString("en-US")} unknown
								</Button>
							</div>
						</Notice>
					)}
				</CardContent>
			</Card>

			{kind !== "single" && (
				<JobBreakdown
					rows={all}
					onPickDomain={(domain) => {
						setQuery(`@${domain}`);
						setFilter("all");
						setPage(0);
						document.getElementById("results-table")?.scrollIntoView({ behavior: "smooth", block: "start" });
					}}
				/>
			)}

			<FilterBar
				choices={filterChoices}
				filter={filter}
				counts={counts}
				total={total}
				onFilter={pickFilter}
				query={query}
				onQuery={(q) => { setQuery(q); setPage(0); }}
				searchBox={searchBox}
			/>
			<ResultsTable
				rows={pageRows}
				loaded={loaded}
				columnsDef={columnsDef}
				columns={columns}
				sort={sort}
				onSort={(key) => { setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 })); setPage(0); }}
				open={open}
				onToggle={toggleOpen}
				page={page}
				pages={pages}
				matching={visible.length}
				onPage={setPage}
				filtered={filter !== "all" || !!query.trim()}
				onClear={() => { setQuery(""); pickFilter("all"); }}
			/>
			<p className="mt-3 hidden text-xs text-muted-foreground sm:block">
				Click a row to see every detail. Click a column heading to sort. Keys: <kbd className="rounded border bg-muted px-1 font-mono">/</kbd> search,{" "}
				<kbd className="rounded border bg-muted px-1 font-mono">1</kbd>–<kbd className="rounded border bg-muted px-1 font-mono">{Math.min(9, filterChoices.length)}</kbd> filter, <kbd className="rounded border bg-muted px-1 font-mono">Esc</kbd> clear search.
			</p>

			<ConfirmDialog
				open={confirm === "cancel"}
				onOpenChange={(o) => !o && setConfirm(null)}
				title="Stop this list?"
				description={`${pending.toLocaleString("en-US")} addresses are pending. Waiting checks will be cancelled. Checks already in progress may finish, but won't restart after a failure. Existing results are kept.`}
				confirmLabel="Stop checking"
				destructive
				pending={busy}
				onConfirm={() => act("cancel")}
			/>
			<ConfirmDialog
				open={confirm === "recheck"}
				onOpenChange={(o) => !o && setConfirm(null)}
				title={`Re-check ${recheckCount(recheckWhat).toLocaleString("en-US")} ${recheckWhat.noun}?`}
				description={`They go back into the queue and use your free checks again; each gets a fresh result. ${recheckWhat.note}`}
				confirmLabel="Re-check"
				pending={busy}
				onConfirm={() => act("recheck")}
			/>
		</>
	);
}
