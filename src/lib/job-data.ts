import "server-only";
import { and, asc, eq, gt } from "drizzle-orm";
import writeXlsxFile from "write-excel-file/node";
import { db } from "@/db";
import { type job, task } from "@/db/app-schema";
import { bulkSummary } from "@/lib/bulk-summary";
import { getDispatcherStatus, getUsage, jobCounts, jobPace, jobRetrying, jobReused } from "@/lib/jobs";
import { type RowStatus, rowStatus, summarize } from "@/lib/results";

// What a results page reads: shared by the owner's API and read-only share links.

type Job = typeof job.$inferSelect;

/**
 * Counts per status plus what the queue is waiting on. A shared view gets no
 * owner details: the owner's usage is left out, and so is the share token.
 */
export async function jobProgress(j: Job, opts: { shared?: boolean } = {}) {
	const working = j.status === "queued" || j.status === "running";
	const [counts, usage, dispatcher, perMinute, reused, retrying] = await Promise.all([
		jobCounts(j.id), opts.shared ? null : getUsage(j.userId), getDispatcherStatus(), working ? jobPace(j.id) : null, jobReused(j.id),
		working ? jobRetrying(j.id) : { n: 0, next: null },
	]);
	return {
		job: opts.shared ? { ...j, shareToken: undefined } : j,
		counts,
		summary: bulkSummary(counts),
		usage: usage ?? { used: 0, cap: Number.MAX_SAFE_INTEGER, waiting: 0, resetsAt: null },
		checker: { online: dispatcher.online, pausedUntil: dispatcher.pausedUntil ?? null, mailBlocked: dispatcher.mailBlocked },
		/** Checks finished per minute lately; null when not measured. */
		perMinute,
		/** Results copied from earlier checks; they used no checks. */
		reused,
		/** Waiting because their mail server asked us to try again later. */
		retrying,
	};
}

/**
 * Table rows for a job, summarised (no raw engine data). With `since` only
 * rows that changed after that time are returned, so polling stays cheap.
 */
export async function jobRows(jobId: string, since: string | null) {
	const sinceDate = since ? new Date(since) : null;
	const where = sinceDate && !Number.isNaN(sinceDate.getTime())
		? and(eq(task.jobId, jobId), gt(task.updatedAt, sinceDate))
		: eq(task.jobId, jobId);
	const now = new Date().toISOString();
	const rows = await db.select().from(task).where(where).orderBy(asc(task.idx));
	return {
		now,
		rows: rows.map((t) => {
			const status = rowStatus(t.status, t.reachable);
			const fix = (t.result as { skipped?: { fix?: string | null } } | null)?.skipped?.fix ?? null;
			return { id: t.id, idx: t.idx, email: t.email, contact: t.contact, status, reusedFrom: t.reusedFrom, ...summarize(t.email, status, t.result, t.skipReason, fix) };
		}),
	};
}

const FILTERS: Record<string, (s: RowStatus) => boolean> = {
	all: () => true,
	usable: (s) => s === "safe" || s === "risky",
	safe: (s) => s === "safe",
	risky: (s) => s === "risky",
	invalid: (s) => s === "invalid",
	unknown: (s) => s === "unknown",
	skipped: (s) => s === "skipped",
	duplicate: (s) => s === "duplicate",
	failed: (s) => s === "failed",
	stopped: (s) => s === "cancelled",
};

function csvField(v: unknown) {
	let s = v === null || v === undefined ? "" : String(v);
	// Keep spreadsheets from running it as a formula; a leading tab or carriage
	// return can also start one in some spreadsheet apps (OWASP CSV injection).
	if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
	return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const yn = (v: boolean | null) => (v === null ? "" : v ? "Yes" : "No");

/** The job as a CSV (default) or Excel download, original columns first. */
export async function jobExport(j: Job, params: URLSearchParams) {
	const filterName = params.get("filter") ?? "all";
	const keep = FILTERS[filterName] ?? FILTERS.all;
	const excel = params.get("format") === "xlsx";

	const rows = await db.select().from(task).where(eq(task.jobId, j.id)).orderBy(asc(task.idx));
	const head = ["email", ...j.columns, "result", "next_step", "reason", "suggested_fix", "mailbox_exists", "catch_all", "disposable",
		"role_account", "mailbox_disabled", "inbox_full", "free_provider", "mail_server", "server_reply", "earlier_result_from"];
	const table: string[][] = [head];
	for (const t of rows) {
		const status = rowStatus(t.status, t.reachable);
		if (!keep(status)) continue;
		const fix = (t.result as { skipped?: { fix?: string | null } } | null)?.skipped?.fix ?? null;
		const s = summarize(t.email, status, t.result, t.skipReason, fix);
		table.push([
			t.email, ...j.columns.map((c) => t.contact[c] ?? ""),
			status === "queued" || status === "running" ? "not checked yet" : status === "cancelled" ? "stopped" : status, s.next, s.reason, s.suggestion,
			yn(s.deliverable), yn(s.catchAll), yn(s.disposable), yn(s.role), yn(s.disabled), yn(s.fullInbox), yn(s.free),
			s.mailServer, s.serverReply, t.reusedFrom ? t.reusedFrom.toISOString().slice(0, 10) : "",
		].map((v) => (v === null || v === undefined ? "" : String(v))));
	}
	const base = j.name.replace(/\.(csv|txt)$/i, "").replace(/[^\w.-]+/g, "-").slice(0, 40) || "results";
	const file = `${base}-${filterName}-${new Date().toISOString().slice(0, 10)}`;
	if (excel) {
		// Every cell is written as text, so nothing in it can run as a formula.
		const data = table.map((row, i) => row.map((value) => ({ value, type: String, ...(i === 0 ? { fontWeight: "bold" as const } : {}) })));
		const widths = head.map((h) => ({ width: h === "email" ? 32 : h === "reason" || h === "server_reply" ? 48 : 16 }));
		const buffer = await writeXlsxFile(data, { sheet: "Results", stickyRowsCount: 1, columns: widths }).toBuffer();
		return new Response(new Uint8Array(buffer), {
			headers: {
				"content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
				"content-disposition": `attachment; filename="${file}.xlsx"`,
			},
		});
	}
	return new Response("﻿" + table.map((row) => row.map(csvField).join(",")).join("\r\n"), {
		headers: {
			"content-type": "text/csv; charset=utf-8",
			"content-disposition": `attachment; filename="${file}.csv"`,
		},
	});
}
