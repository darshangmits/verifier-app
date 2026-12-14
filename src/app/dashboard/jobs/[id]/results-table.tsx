"use client";

import { ChevronRight, Search, SearchX } from "lucide-react";
import { Fragment, useMemo } from "react";
import { CopyButton } from "@/components/app/copy-button";
import { EmptyState } from "@/components/app/feedback";
import { ResultDetails } from "@/components/app/result-details";
import { chipClass } from "@/components/app/stat-tile";
import { NextStepLabel, StatusBadge, statusLabel } from "@/components/app/status";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { RowStatus, Summary } from "@/lib/results";
import { cn } from "@/lib/utils";
import { ORDER, PAGE, type Row, STEP_ORDER, YN } from "./job-helpers";

export type Column = { key: string; label: string; sortValue: (r: Row) => string | number | boolean | null; cell: (r: Row) => React.ReactNode };
export type Sort = { key: string; dir: 1 | -1 };

/** The table's columns: fixed ones, then the list's own columns, then the details. */
export function useResultColumns(columns: string[]): Column[] {
	return useMemo(() => {
		const b = (key: keyof Summary, label: string, good: boolean): Column => ({
			key, label, sortValue: (r) => r[key] as boolean | null, cell: (r) => <YN v={r[key] as boolean | null} good={good} />,
		});
		return [
			{ key: "#", label: "#", sortValue: (r) => r.idx, cell: (r) => <span className="text-muted-foreground tabular-nums">{r.idx + 1}</span> },
			{ key: "email", label: "Email", sortValue: (r) => r.email.toLowerCase(), cell: (r) => (
				<span className="group/email font-medium break-all">{r.email}<CopyButton text={r.email} label={`Copy ${r.email}`} className="ml-1 align-middle opacity-0 group-hover/email:opacity-100 focus-visible:opacity-100" />{r.suggestion && <span className="block text-xs font-normal text-risky">Did you mean {r.suggestion}?</span>}{r.reusedFrom && <span className="block text-xs font-normal text-muted-foreground">Earlier result from <LocalTime value={r.reusedFrom} mode="date" /> · no check used</span>}</span>
			) },
			{ key: "status", label: "Result", sortValue: (r) => ORDER.indexOf(r.status), cell: (r) => <StatusBadge status={r.status} /> },
			{ key: "next", label: "Next step", sortValue: (r) => (r.next ? STEP_ORDER.indexOf(r.next) : null), cell: (r) => <NextStepLabel step={r.next} /> },
			{ key: "reason", label: "Reason", sortValue: (r) => r.reason, cell: (r) => <span className="block min-w-56 max-w-sm whitespace-normal text-muted-foreground">{r.reason}</span> },
			...columns.map((c): Column => ({ key: "c:" + c, label: c, sortValue: (r) => (r.contact[c] ?? "").toLowerCase(), cell: (r) => <span className="block max-w-48 truncate" title={r.contact[c]}>{r.contact[c]}</span> })),
			b("deliverable", "Mailbox exists", true),
			b("catchAll", "Catch-all", false),
			b("disposable", "Disposable", false),
			b("role", "Role", false),
			{ key: "free", label: "Free provider", sortValue: (r) => r.free, cell: (r) => (r.free === null ? <span className="text-muted-foreground">—</span> : r.free ? "Yes" : "No") },
			{ key: "mx", label: "Mail server", sortValue: (r) => r.mailServer ?? "", cell: (r) => <span className="text-muted-foreground">{r.mailServer ?? "—"}</span> },
		];
	}, [columns]);
}

/** Result chips (with counts and 1–9 shortcuts) and the search box. */
export function FilterBar({ choices, filter, counts, total, onFilter, query, onQuery, searchBox }: {
	choices: readonly (RowStatus | "all")[];
	filter: RowStatus | "all";
	counts: Partial<Record<RowStatus, number>>;
	total: number;
	onFilter: (f: RowStatus | "all") => void;
	query: string;
	onQuery: (q: string) => void;
	searchBox: React.RefObject<HTMLInputElement | null>;
}) {
	return (
		<div id="results-table" className="mt-5 flex scroll-mt-20 flex-wrap items-center justify-between gap-3">
			<div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by result">
				{choices.map((f, i) => (
					<button
						key={f}
						type="button"
						aria-pressed={filter === f}
						aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
						title={i < 9 ? `Shortcut: ${i + 1}` : undefined}
						onClick={() => onFilter(f)}
						className={chipClass(filter === f)}
					>
						{f === "all" ? "All" : statusLabel(f)}{" "}
						<span className="font-normal opacity-70 tabular-nums">{f === "all" ? total : counts[f]}</span>
					</button>
				))}
			</div>
			<div className="relative w-full sm:w-64">
				<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
				<Input ref={searchBox} type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search email, name, reason…" className="h-9 pl-8 sm:pr-8" aria-label="Search results" aria-keyshortcuts="/" />
				{!query && <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border bg-muted px-1.5 font-mono text-2xs text-muted-foreground sm:block">/</kbd>}
			</div>
		</div>
	);
}

function LoadingRows({ cols }: { cols: number }) {
	return Array.from({ length: 6 }, (_, i) => (
		<tr key={i} aria-hidden>
			<td className="border-b" />
			<td colSpan={cols} className="border-b px-3 py-3">
				<div className="flex items-center gap-4">
					<Skeleton className="h-4 w-6" />
					<Skeleton className="h-4 w-56" />
					<Skeleton className="h-5 w-16 rounded-full" />
					<Skeleton className="h-4 w-40" />
				</div>
			</td>
		</tr>
	));
}

/** Phones get one card per address; wider screens a sortable table. Rows expand to every detail. */
export function ResultsTable({ rows, loaded, columnsDef, columns, sort, onSort, open, onToggle, page, pages, matching, onPage, filtered, onClear }: {
	rows: Row[];
	loaded: boolean;
	columnsDef: Column[];
	columns: string[];
	sort: Sort;
	onSort: (key: string) => void;
	open: Set<number>;
	onToggle: (id: number) => void;
	page: number;
	pages: number;
	/** Rows matching the filter and search, across pages. */
	matching: number;
	onPage: (page: number) => void;
	filtered: boolean;
	onClear: () => void;
}) {
	const empty = loaded && !rows.length && (
		<EmptyState
			bare
			icon={SearchX}
			title="No addresses match"
			actions={filtered && <Button variant="outline" onClick={onClear}>Clear filter and search</Button>}
		/>
	);
	return (
		<Card className="mt-3 py-0">
			{/* Phones: one card per address. Tap to see every detail. */}
			<ul className="divide-y sm:hidden" aria-busy={!loaded}>
				{!loaded && Array.from({ length: 4 }, (_, i) => (
					<li key={i} className="grid gap-2 px-4 py-3" aria-hidden>
						<Skeleton className="h-5 w-20 rounded-full" />
						<Skeleton className="h-4 w-3/4" />
						<Skeleton className="h-3.5 w-1/2" />
					</li>
				))}
				{empty && <li>{empty}</li>}
				{rows.map((r) => {
					const isOpen = open.has(r.id);
					return (
						<li key={r.id} className={cn(isOpen && "bg-muted/40")}>
							<button type="button" className="flex w-full items-start gap-3 px-4 py-3 text-left" onClick={() => onToggle(r.id)} aria-expanded={isOpen}>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										<StatusBadge status={r.status} />
										{r.next && <NextStepLabel step={r.next} className="text-xs" />}
									</div>
									<p className="mt-1.5 font-medium break-all">{r.email}</p>
									{r.suggestion && <p className="text-xs text-risky">Did you mean {r.suggestion}?</p>}
									{r.reusedFrom && <p className="text-xs text-muted-foreground">Earlier result from <LocalTime value={r.reusedFrom} mode="date" /> · no check used</p>}
									<p className="mt-0.5 text-sm text-muted-foreground">{r.reason}</p>
								</div>
								<ChevronRight className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
							</button>
							{isOpen && (
								<div className="px-4 pb-4">
									<ResultDetails row={r} contact={columns.map((c) => [c, r.contact[c] ?? ""])} />
								</div>
							)}
						</li>
					);
				})}
			</ul>
			<div className="hidden max-h-[70vh] overflow-auto sm:block">
				<table className="w-full border-separate border-spacing-0 text-sm" aria-busy={!loaded}>
					<thead>
						<tr>
							<th className="sticky top-0 z-10 w-8 border-b bg-card" />
							{columnsDef.map((c) => (
								<th
									key={c.key}
									className={cn(
										"sticky top-0 z-10 border-b bg-card p-0 text-left text-2xs font-bold tracking-wide whitespace-nowrap text-muted-foreground uppercase",
										sort.key === c.key && "text-foreground",
									)}
									aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
								>
									<button type="button" className="w-full px-3 py-2.5 text-left uppercase outline-none select-none hover:text-foreground focus-visible:bg-muted" onClick={() => onSort(c.key)}>
										{c.label}
										{sort.key === c.key && <span className="ml-1 text-primary" aria-hidden>{sort.dir === 1 ? "▲" : "▼"}</span>}
									</button>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{!loaded && <LoadingRows cols={columnsDef.length} />}
						{empty && <tr><td colSpan={columnsDef.length + 1}>{empty}</td></tr>}
						{rows.map((r) => {
							const isOpen = open.has(r.id);
							return (
								<Fragment key={r.id}>
									<tr className={cn("cursor-pointer hover:bg-muted/50", isOpen && "bg-muted/50")} onClick={() => onToggle(r.id)}>
										<td className="border-b pl-3 align-top text-muted-foreground">
											<button
												type="button"
												className="mt-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
												aria-expanded={isOpen}
												aria-label={`${isOpen ? "Hide" : "Show"} details for ${r.email}`}
												onClick={(e) => { e.stopPropagation(); onToggle(r.id); }}
											>
												<ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} />
											</button>
										</td>
										{columnsDef.map((c) => (
											<td key={c.key} className="border-b px-3 py-2.5 align-top whitespace-nowrap">{c.cell(r)}</td>
										))}
									</tr>
									{isOpen && (
										<tr className="bg-muted/30">
											<td />
											<td colSpan={columnsDef.length} className="border-b px-3 pt-1 pb-5">
												<div className="sticky left-0 max-w-[min(100%,960px)]">
													<ResultDetails row={r} contact={columns.map((c) => [c, r.contact[c] ?? ""])} />
												</div>
											</td>
										</tr>
									)}
								</Fragment>
							);
						})}
					</tbody>
				</table>
			</div>
			{pages > 1 && (
				<div className="flex items-center justify-between border-t px-4 py-2 text-sm text-muted-foreground">
					<span className="tabular-nums">
						{(page * PAGE + 1).toLocaleString("en-US")}–{Math.min(matching, (page + 1) * PAGE).toLocaleString("en-US")} of {matching.toLocaleString("en-US")}
					</span>
					<div className="flex gap-2">
						<Button variant="outline" size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</Button>
						<Button variant="outline" size="sm" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</Button>
					</div>
				</div>
			)}
		</Card>
	);
}
