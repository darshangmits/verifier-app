import { NextStepLabel, StatusBadge, SummaryBar } from "@/components/app/status";
import type { NextStep, RowStatus } from "@/lib/results";

/** Sample rows for the home page; made-up addresses on reserved example domains. */
const ROWS: { email: string; status: RowStatus; reason: string; next: NextStep }[] = [
	{ email: "maria.lopez@example.com", status: "safe", reason: "SMTP check passed; delivery is not guaranteed.", next: "Send" },
	{ email: "sales@example.org", status: "risky", reason: "The domain accepts every address, so this mailbox can't be confirmed.", next: "Send with care" },
	{ email: "j.smith@example.net", status: "invalid", reason: "The address does not exist or cannot receive email.", next: "Remove" },
];

const COUNTS = { safe: 6120, risky: 1480, unknown: 310, invalid: 1690, skipped: 400 } as const;

/** What a result looks like, using the same components as the dashboard. */
export function ExampleResults() {
	return (
		<div className="grid gap-4 lg:grid-cols-5">
			<div className="rounded-xl border bg-card p-5 lg:col-span-3">
				<p className="text-xs font-medium text-muted-foreground">Example · single addresses</p>
				<ul className="mt-3 divide-y">
					{ROWS.map((r) => (
						<li key={r.email} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
							<StatusBadge status={r.status} />
							<span className="min-w-0 flex-1 truncate font-medium">{r.email}</span>
							<NextStepLabel step={r.next} className="text-sm" />
							<p className="w-full text-sm text-muted-foreground">{r.reason}</p>
						</li>
					))}
				</ul>
			</div>
			<div className="flex flex-col rounded-xl border bg-card p-5 lg:col-span-2">
				<p className="text-xs font-medium text-muted-foreground">Example · a list of 10,000</p>
				<p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">7,600 <span className="text-base font-normal text-muted-foreground">usable</span></p>
				<p className="mt-1 text-sm text-muted-foreground">400 typos and throwaway addresses were skipped without using checks.</p>
				<SummaryBar counts={COUNTS} className="mt-auto pt-5" />
			</div>
		</div>
	);
}
