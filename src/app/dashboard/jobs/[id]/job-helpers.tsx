import { FileSpreadsheet } from "lucide-react";
import { LocalTime } from "@/components/local-time";
import type { JobSheet } from "@/db/app-schema";
import { bulkSummary } from "@/lib/bulk-summary";
import { duration } from "@/lib/format";
import { sheetUrl } from "@/lib/google-api";
import type { NextStep, RowStatus, Summary } from "@/lib/results";

export type Row = Summary & { id: number; idx: number; email: string; contact: Record<string, string>; status: RowStatus; reusedFrom: string | null };
export type Progress = {
	job: { status: string; total: number; finishedAt: string | null; sheet: JobSheet | null; sheetSyncedAt: string | null; shareToken?: string | null };
	counts: Partial<Record<RowStatus, number>>;
	usage: { used: number; cap: number; resetsAt: string | null };
	checker: { online: boolean; pausedUntil: string | null; mailBlocked: { since: string; reason: string } | null };
	perMinute: number | null;
	reused: number;
	retrying: { n: number; next: string | null };
};

export const PAGE = 100;
export type RecheckChoice = { label: string; noun: string; results: ("unknown" | "risky" | "invalid" | "safe" | "failed")[]; note: string };
export const RECHECK_CHOICES: RecheckChoice[] = [
	{ label: "Unknown", noun: "unknown addresses", results: ["unknown"], note: "Addresses whose mail server didn't respond usually succeed later; other unknowns, often Outlook, Hotmail and Yahoo, may stay unknown." },
	{ label: "Risky", noun: "risky addresses", results: ["risky"], note: "Catch-all domains usually stay risky; a full inbox or a disabled mailbox may have changed." },
	{ label: "Invalid", noun: "invalid addresses", results: ["invalid"], note: "Useful when a mailbox was just created or a domain's mail servers were fixed." },
	{ label: "Failed", noun: "failed addresses", results: ["failed"], note: "These couldn't be checked at all and were not charged." },
	{ label: "Safe", noun: "safe addresses", results: ["safe"], note: "Useful before sending to an older list: mailboxes get closed over time." },
	{ label: "Everything", noun: "addresses", results: ["safe", "risky", "invalid", "unknown", "failed"], note: "Use this to refresh an old list before sending." },
];
export const ORDER: RowStatus[] = ["safe", "risky", "invalid", "unknown", "failed", "running", "queued", "duplicate", "skipped", "cancelled"];
export const STEP_ORDER: NextStep[] = ["Send", "Send with care", "Fix typo", "Re-check later", "Remove"];
export const FILTERS: RowStatus[] = ["safe", "risky", "invalid", "unknown", "failed", "running", "queued", "duplicate", "skipped", "cancelled"];

export function YN({ v, good }: { v: boolean | null; good: boolean }) {
	if (v === null) return <span className="text-muted-foreground">—</span>;
	const ok = good ? v : !v;
	return <span className={ok ? "text-safe" : "text-invalid"}>{v ? "Yes" : "No"}</span>;
}

/** Browser notifications, where this browser supports them. */
export function notificationPermission(): NotificationPermission | null {
	return typeof window !== "undefined" && "Notification" in window ? Notification.permission : null;
}

/** "around 4:35 PM", or with the day when it's not today. */
function finishTime(minutes: number) {
	return clockTime(new Date(Date.now() + minutes * 60_000));
}

/** "4:35 PM", or with the day when it's not today. */
function clockTime(at: Date) {
	const sameDay = at.toDateString() === new Date().toDateString();
	return at.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** Where results are written in Google Sheets, and how the last update went. */
export function SheetLine({ sheet, syncedAt }: { sheet: JobSheet; syncedAt: string | null }) {
	return (
		<p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
			<FileSpreadsheet className="size-4" />
			Results are written to
			<a href={sheetUrl(sheet.spreadsheetId, sheet.sheetId)} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-4 hover:underline">
				{sheet.title} › {sheet.tab}
			</a>
			{sheet.error
				? <span className="text-destructive">· {sheet.error}</span>
				: syncedAt ? <span>· last update <LocalTime value={syncedAt} mode="time" /></span> : <span>· first update within a minute</span>}
			{!sheet.error && !!sheet.missing && (
				<span>· {sheet.missing.toLocaleString("en-US")} not found in the sheet (email changed or row deleted); download the CSV for those</span>
			)}
		</p>
	);
}

/** One sentence on where the list is: done, paused, waiting and why, or how long is left. */
export function statusLine(progress: Progress | null, { paused, stopped, blocked }: { paused: boolean; stopped: boolean; blocked: boolean }) {
	if (!progress) return "Loading…";
	const counts = progress.counts;
	const summary = bulkSummary(counts);
	const pending = (counts.queued ?? 0) + (counts.running ?? 0);
	const done = summary.verified;
	const retrying = progress.retrying ?? { n: 0, next: null };
	const fmt = (n: number) => n.toLocaleString("en-US");
	const retryNote = retrying.n && retrying.next
		? ` ${fmt(retrying.n)} of them ${retrying.n === 1 ? "is" : "are"} waiting because ${retrying.n === 1 ? "its mail server" : "their mail servers"} asked to try again later; the next try is around ${clockTime(new Date(retrying.next))}.`
		: "";
	if (stopped) return `Stopped. ${fmt(done)} checked. Your results are saved.${summary.inProgress ? " Checks already in progress are finishing; no new checks will start." : " Start a new verification whenever you are ready."}`;
	if (paused) return `Paused. ${fmt(done)} checked; ${fmt(summary.pending)} pending.${summary.inProgress ? " Checks already in progress are saving their results." : " Resume to continue from here."}`;
	if (!pending) return `Completed. ${fmt(done)} checked${summary.failed ? `, ${fmt(summary.failed)} failed` : ""}${summary.skipped ? `, ${fmt(summary.skipped)} skipped` : ""}.`;
	if (!progress.checker.online) return `${fmt(pending)} waiting. The verification server is offline right now; checking continues automatically when it's back.`;
	if (blocked) return `${fmt(done)} checked, ${fmt(pending)} waiting. Checking is paused because our server can't reach mail servers right now. Your list is saved, waiting addresses aren't charged, and checking continues automatically.`;
	if (progress.usage.used >= progress.usage.cap) return `${fmt(pending)} waiting. You've used today's ${fmt(progress.usage.cap)} free checks; the rest continue automatically after midnight.`;
	if (retrying.n >= pending) return `${fmt(done)} checked, ${fmt(pending)} waiting.${retryNote} You can close this page.`;
	if (progress.perMinute) {
		const minutes = pending / progress.perMinute;
		return `${fmt(done)} checked, ${fmt(pending)} waiting. About ${duration(minutes)} left${minutes >= 5 ? `, finishing around ${finishTime(minutes)}` : ""}.${retryNote} You can close this page.`;
	}
	return `${fmt(done)} checked, ${fmt(pending)} waiting. At least ${duration(Math.max(1, pending / 10))} to go, since checks are spaced out to protect results.${retryNote} You can close this page.`;
}
