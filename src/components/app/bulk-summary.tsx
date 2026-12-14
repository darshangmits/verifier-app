import type { BulkSummary as Counts } from "@/lib/bulk-summary";

export function BulkSummary({ summary, preview = false }: { summary: Counts; preview?: boolean }) {
	const percent = Math.floor(summary.percent * 10) / 10;
	// Results: the counts that matter always show; the rest only when they happen.
	const items: [string, number, string?][] = preview
		? [
			["Total", summary.total], ["Unique", summary.unique], ["Duplicates", summary.duplicates],
			["Verified", summary.verified], ["Pending", summary.pending], ["In Progress", summary.inProgress],
			["Failed", summary.failed], ["Stopped", summary.stopped],
		]
		: [
			["Total", summary.total, summary.duplicates ? `${summary.unique.toLocaleString("en-US")} unique` : undefined],
			["Checked", summary.verified, `${percent}% done`],
			["Waiting", summary.pending],
		];
	if (!preview) {
		const extra: [string, number][] = [
			["Checking now", summary.inProgress], ["Duplicates", summary.duplicates],
			["Failed", summary.failed], ["Stopped", summary.stopped],
		];
		items.push(...extra.filter(([, n]) => n > 0));
	}
	if (summary.skipped) items.push(["Skipped", summary.skipped]);
	return (
		<dl className={preview ? "grid grid-cols-2 gap-3" : "grid grid-cols-2 gap-3 sm:grid-cols-4"} aria-label="Verification summary">
			{items.map(([label, count, note]) => (
				<div key={label} className="rounded-lg border bg-muted/20 px-3 py-2">
					<dt className="text-xs text-muted-foreground">{label}</dt>
					<dd className="mt-1 text-lg font-semibold tabular-nums">
						{count.toLocaleString("en-US")}
						{note && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{note}</span>}
					</dd>
				</div>
			))}
		</dl>
	);
}
