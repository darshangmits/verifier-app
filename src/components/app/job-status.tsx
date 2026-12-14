import { StatusBadge } from "@/components/app/status";
import type { job } from "@/db/app-schema";
import type { RowStatus } from "@/lib/results";
import { bulkSummary } from "@/lib/bulk-summary";

const DOT: Record<string, string> = {
	safe: "var(--chart-safe)",
	risky: "var(--chart-risky)",
	unknown: "var(--chart-unknown)",
	invalid: "var(--chart-invalid)",
};

/** Compact outcome for a job in lists: the single verdict, progress, or a short tally. */
export function JobStatusText({ job: j, counts }: { job: typeof job.$inferSelect; counts: Record<string, number> }) {
	if (j.kind === "single") {
		const s = (Object.keys(counts)[0] ?? "queued") as RowStatus;
		return <StatusBadge status={s} />;
	}
	if (j.status === "cancelled") return <span className="text-xs text-muted-foreground">Stopped</span>;
	if (j.status === "paused") return <span className="text-xs text-muted-foreground">Paused</span>;
	const waiting = (counts.queued ?? 0) + (counts.running ?? 0);
	if (waiting) {
		return <span className="text-xs text-muted-foreground tabular-nums">{Math.floor(bulkSummary(counts).percent)}% processed</span>;
	}
	return (
		<span className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
			{(["safe", "risky", "unknown", "invalid"] as const)
				.filter((k) => counts[k])
				.map((k) => (
					<span key={k} className="inline-flex items-center gap-1">
						<i className="inline-block size-2 rounded-full" style={{ background: DOT[k] }} />
						{counts[k]} {k}
					</span>
				))}
			{!!counts.skipped && <span>{counts.skipped} skipped</span>}
			{!!counts.duplicate && <span>{counts.duplicate} duplicate</span>}
			{!!counts.failed && <span>{counts.failed} failed</span>}
		</span>
	);
}
