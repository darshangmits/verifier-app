import { StatusBadge } from "@/components/app/status";

type Row = { verdict: "safe" | "risky" | "invalid" | "unknown" | "unchecked"; bounced: number; delivered: number };

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 1000) / 10}%` : "—");

/**
 * Reported outcomes by the verdict we gave. "Safe" should rarely bounce and
 * "invalid" should rarely be delivered; anything else was a wrong answer.
 */
export function AccuracyTable({ rows }: { rows: Row[] }) {
	const shown = rows.filter((r) => r.bounced + r.delivered > 0);
	if (!shown.length) return <p className="text-sm text-muted-foreground">No reports yet.</p>;
	return (
		<div className="overflow-x-auto">
			<table className="w-full text-sm tabular-nums">
				<thead>
					<tr className="text-left text-2xs font-bold tracking-wide text-muted-foreground uppercase">
						<th className="pb-2 font-bold">Our verdict</th>
						<th className="pb-2 text-right font-bold">Bounced</th>
						<th className="pb-2 text-right font-bold">Delivered</th>
						<th className="pb-2 text-right font-bold">Bounce rate</th>
					</tr>
				</thead>
				<tbody>
					{shown.map((r) => (
						<tr key={r.verdict} className="border-t">
							<td className="py-2">
								{r.verdict === "unchecked" ? <span className="text-muted-foreground">Not checked here</span> : <StatusBadge status={r.verdict} />}
							</td>
							<td className="py-2 text-right">{r.bounced.toLocaleString("en-US")}</td>
							<td className="py-2 text-right">{r.delivered.toLocaleString("en-US")}</td>
							<td className="py-2 text-right">{pct(r.bounced, r.bounced + r.delivered)}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** One line on the answers that were wrong: safe addresses that bounced, invalid ones that were delivered. */
export function accuracyHeadline(rows: Row[]) {
	const safe = rows.find((r) => r.verdict === "safe");
	const invalid = rows.find((r) => r.verdict === "invalid");
	const parts: string[] = [];
	if (safe && safe.bounced + safe.delivered) parts.push(`${pct(safe.bounced, safe.bounced + safe.delivered)} of reported “safe” addresses bounced`);
	if (invalid && invalid.bounced + invalid.delivered) parts.push(`${pct(invalid.delivered, invalid.bounced + invalid.delivered)} of reported “invalid” addresses were delivered`);
	return parts.join("; ");
}
