/** Counts refer to uploaded rows; only the first occurrence of an email is queued. */
export function bulkSummary(counts: Partial<Record<string, number>>) {
	const n = (key: string) => counts[key] ?? 0;
	const total = Object.values(counts).reduce<number>((sum, count) => sum + (count ?? 0), 0);
	const duplicates = n("duplicate");
	const verified = n("safe") + n("risky") + n("invalid") + n("unknown");
	const failed = n("failed");
	const skipped = n("skipped");
	const unique = total - duplicates;
	return {
		total, unique, duplicates, verified,
		pending: n("queued"), inProgress: n("running"), failed,
		stopped: n("cancelled"), skipped,
		// Stopping a list does not turn unfinished checks into completed work.
		percent: unique ? Math.min(100, ((verified + failed + skipped) / unique) * 100) : 0,
	};
}

export type BulkSummary = ReturnType<typeof bulkSummary>;
