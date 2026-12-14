"use client";

import { useMemo } from "react";
import { StatusBadge, statusLabel } from "@/components/app/status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { RowStatus } from "@/lib/results";

type Row = { email: string; status: RowStatus; reason: string };
type Verdict = "safe" | "risky" | "unknown" | "invalid";

// Same colors and order as the summary bar, whose neighbours were checked to stay distinguishable.
const VERDICTS: { key: Verdict; fill: string }[] = [
	{ key: "safe", fill: "var(--chart-safe)" },
	{ key: "risky", fill: "var(--chart-risky)" },
	{ key: "unknown", fill: "var(--chart-unknown)" },
	{ key: "invalid", fill: "var(--chart-invalid)" },
];
const TOP_DOMAINS = 8;
const TOP_REASONS = 6;
/** Below this many checked addresses a breakdown says little. */
const MIN_CHECKED = 10;

const isVerdict = (s: RowStatus): s is Verdict => s === "safe" || s === "risky" || s === "unknown" || s === "invalid";
const pct = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;

/** One domain's results as a thin part-to-whole bar; each part names itself on hover. */
function DomainBar({ counts, total }: { counts: Partial<Record<Verdict, number>>; total: number }) {
	const parts = VERDICTS.filter((v) => counts[v.key]);
	return (
		<div role="img" aria-label={parts.map((p) => `${statusLabel(p.key)} ${counts[p.key]}`).join(", ")} className="flex h-2.5 gap-0.5">
			{parts.map((p) => (
				<div
					key={p.key}
					className="h-full min-w-[3px] first:rounded-l-[4px] last:rounded-r-[4px]"
					style={{ flex: `${counts[p.key]} 1 0`, background: p.fill }}
					title={`${statusLabel(p.key)}: ${counts[p.key]!.toLocaleString("en-US")} (${pct(counts[p.key]!, total)})`}
				/>
			))}
		</div>
	);
}

/**
 * Where a list's results come from: the domains with the most addresses and the
 * commonest reasons an address came back unknown or risky. Picking a domain
 * filters the results table to it.
 */
export function JobBreakdown({ rows, onPickDomain }: { rows: Row[]; onPickDomain: (domain: string) => void }) {
	const { domains, reasons, checked } = useMemo(() => {
		const byDomain = new Map<string, Partial<Record<Verdict, number>> & { total: number }>();
		const byReason = new Map<string, { status: Verdict; n: number }>();
		let checked = 0;
		for (const r of rows) {
			if (!isVerdict(r.status)) continue;
			checked++;
			const domain = r.email.slice(r.email.lastIndexOf("@") + 1).toLowerCase();
			const d = byDomain.get(domain) ?? { total: 0 };
			d[r.status] = (d[r.status] ?? 0) + 1;
			d.total++;
			byDomain.set(domain, d);
			if (r.status === "unknown" || r.status === "risky") {
				const key = `${r.status}|${r.reason}`;
				const e = byReason.get(key) ?? { status: r.status, n: 0 };
				e.n++;
				byReason.set(key, e);
			}
		}
		return {
			checked,
			domains: [...byDomain].sort((a, b) => b[1].total - a[1].total).slice(0, TOP_DOMAINS),
			reasons: [...byReason].map(([k, v]) => ({ reason: k.slice(k.indexOf("|") + 1), ...v })).sort((a, b) => b.n - a.n).slice(0, TOP_REASONS),
		};
	}, [rows]);

	if (checked < MIN_CHECKED) return null;
	const otherDomains = checked - domains.reduce((n, [, d]) => n + d.total, 0);

	return (
		<Card className="mt-4">
			<CardHeader>
				<CardTitle>Breakdown</CardTitle>
				<CardDescription>
					Across {checked.toLocaleString("en-US")} checked addresses.{" "}
					<span className="inline-flex flex-wrap gap-x-3 align-middle">
						{VERDICTS.map((v) => (
							<span key={v.key} className="inline-flex items-center gap-1 text-xs">
								<i className="inline-block size-2.5 rounded-[3px]" style={{ background: v.fill }} />
								{statusLabel(v.key)}
							</span>
						))}
					</span>
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-6 lg:grid-cols-2">
				<section>
					<h3 className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">Top domains</h3>
					<ul className="grid gap-1">
						{domains.map(([domain, d]) => (
							<li key={domain}>
								<button
									type="button"
									onClick={() => onPickDomain(domain)}
									className="grid w-full grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted/60"
									title={`Show only @${domain}`}
								>
									<span className="truncate">{domain}</span>
									<DomainBar counts={d} total={d.total} />
									<span className="text-right text-xs text-muted-foreground tabular-nums">
										{d.total.toLocaleString("en-US")} · {pct((d.safe ?? 0) + (d.risky ?? 0), d.total)} usable
									</span>
								</button>
							</li>
						))}
					</ul>
					{otherDomains > 0 && (
						<p className="mt-2 px-1.5 text-xs text-muted-foreground">{otherDomains.toLocaleString("en-US")} more on other domains.</p>
					)}
				</section>
				<section>
					<h3 className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">Why addresses are unknown or risky</h3>
					{reasons.length ? (
						<ul className="grid gap-2">
							{reasons.map((r) => (
								<li key={`${r.status}|${r.reason}`} className="flex items-start gap-3 text-sm">
									<StatusBadge status={r.status} className="mt-0.5" />
									<span className="min-w-0 flex-1 text-muted-foreground">{r.reason}</span>
									<span className="font-semibold tabular-nums">{r.n.toLocaleString("en-US")}</span>
								</li>
							))}
						</ul>
					) : (
						<p className="text-sm text-muted-foreground">None: every checked address came back safe or invalid.</p>
					)}
				</section>
			</CardContent>
		</Card>
	);
}
