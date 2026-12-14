import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/app-shell";
import { Notice } from "@/components/app/feedback";
import { StatTile, StatTiles } from "@/components/app/stat-tile";
import { SummaryBar } from "@/components/app/status";
import { VolumeChart } from "@/components/app/volume-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { getDispatcherStatus } from "@/lib/jobs";
import { requireAdmin } from "@/lib/session";
import { dailyVolume, resultTotals, unknownReasons } from "@/lib/stats";
import type { SelfCheck } from "@/lib/jobs";
import { deliveryAccuracy } from "@/lib/feedback";
import { AccuracyTable, accuracyHeadline } from "@/components/app/accuracy-table";
import { LocalTime } from "@/components/local-time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Platform" };

const TIMEZONE = process.env.APP_TIMEZONE || "UTC";

export default async function AdminPage() {
	await requireAdmin();
	const today = sql`(now() AT TIME ZONE ${TIMEZONE})::date`;
	const [stats] = (
		await db.execute<{
			users: number; new_week: number; suspended: number; active_today: number;
			checks_today: number; queued: number; jobs_week: number;
		}>(sql`SELECT
			(SELECT count(*)::int FROM "user") AS users,
			(SELECT count(*)::int FROM "user" WHERE created_at >= now() - interval '7 days') AS new_week,
			(SELECT count(*)::int FROM "user" WHERE banned) AS suspended,
			(SELECT count(*)::int FROM daily_usage WHERE day = ${today} AND used > 0) AS active_today,
			(SELECT coalesce(sum(used), 0)::int FROM daily_usage WHERE day = ${today}) AS checks_today,
			(SELECT count(*)::int FROM task WHERE status = 'queued') AS queued,
			(SELECT count(*)::int FROM job WHERE created_at >= now() - interval '7 days') AS jobs_week`)
	).rows;
	const [totals, volume, dispatcher, unknowns, accuracy] = await Promise.all([
		resultTotals(null), dailyVolume(null, 30), getDispatcherStatus(), unknownReasons(7), deliveryAccuracy(null),
	]);

	const tiles = [
		{ label: "Users", value: stats.users, sub: `${stats.new_week} new this week · ${stats.suspended} suspended` },
		{ label: "Active today", value: stats.active_today, sub: "users who ran a check" },
		{ label: "Checks today", value: stats.checks_today, sub: `${stats.jobs_week} lists and checks this week` },
		{
			label: "Waiting in queue",
			value: stats.queued,
			sub: dispatcher.online ? "Checker online" : !dispatcher.dispatcherOnline ? "Dispatcher offline" : `Engine not answering: ${dispatcher.engineError ?? "unknown error"}`,
		},
	];

	return (
		<>
			<PageHeader title="Platform" description="Usage across every account." />
			<StatTiles>
				{tiles.map((t) => <StatTile key={t.label} {...t} />)}
			</StatTiles>
			<div className="mt-4 grid gap-4 lg:grid-cols-5">
				<Card className="lg:col-span-3">
					<CardHeader>
						<CardTitle>Checks per day</CardTitle>
						<CardDescription>All users, last 30 days</CardDescription>
					</CardHeader>
					<CardContent><VolumeChart data={volume} /></CardContent>
				</Card>
				<Card className="lg:col-span-2">
					<CardHeader>
						<CardTitle>All results</CardTitle>
						<CardDescription>Every address checked on the platform</CardDescription>
					</CardHeader>
					<CardContent>
						<SummaryBar counts={totals} />
						<p className="mt-4 text-xs text-muted-foreground">
							Checker last seen {dispatcher.lastSeen ? <LocalTime value={dispatcher.lastSeen} /> : "never"}
							{dispatcher.pausedUntil && <> · paused until <LocalTime value={dispatcher.pausedUntil} mode="time" /> ({dispatcher.mailBlocked ? "mail servers unreachable" : "rate limit"})</>}
						</p>
					</CardContent>
				</Card>
			</div>
			<div className="mt-4 grid gap-4 lg:grid-cols-5">
				<Card className="lg:col-span-2">
					<CardHeader>
						<CardTitle>Sending setup</CardTitle>
						<CardDescription>
							{dispatcher.selfCheck
								? <>Checked by the engine <LocalTime value={dispatcher.selfCheck.checkedAt} />{dispatcher.selfCheck.ip && <> · sending from {dispatcher.selfCheck.ip}</>}</>
								: "Not reported yet. Update the engine to get reverse DNS, blocklist and port 25 checks."}
						</CardDescription>
					</CardHeader>
					{dispatcher.mailBlocked && (
						<CardContent>
							<Notice tone="warning">
								<span className="font-medium">Checking is paused</span> since <LocalTime value={dispatcher.mailBlocked.since} mode="time" />: {dispatcher.mailBlocked.reason}{" "}
								Waiting addresses stay queued without using up their tries. Ask the hosting provider to open outgoing port 25.
							</Notice>
						</CardContent>
					)}
					{dispatcher.selfCheck && (
						<CardContent>
							<ul className="grid gap-2.5 text-sm">
								{dispatcher.selfCheck.findings.map((f, i) => (
									<li key={i} className="flex gap-2.5">
										<CheckMark status={f.status} />
										<span className="min-w-0">{f.detail}</span>
									</li>
								))}
							</ul>
						</CardContent>
					)}
				</Card>
				<Card className="lg:col-span-3">
					<CardHeader>
						<CardTitle>Why results are unknown</CardTitle>
						<CardDescription>
							{unknowns.total
								? `${unknowns.total.toLocaleString()} unknown results in the last 7 days, by cause`
								: "No unknown results in the last 7 days"}
						</CardDescription>
					</CardHeader>
					{!!unknowns.total && (
						<CardContent className="overflow-x-auto">
							<table className="w-full text-sm">
								<thead>
									<tr className="text-left text-2xs font-bold tracking-wide text-muted-foreground uppercase">
										<th className="pb-2 font-bold">Cause</th>
										<th className="pb-2 text-right font-bold">Results</th>
										<th className="pb-2 pl-4 font-bold">Most affected domains</th>
									</tr>
								</thead>
								<tbody>
									{unknowns.reasons.map((r) => (
										<tr key={r.reason} className="border-t align-top">
											<td className="py-2 pr-2">{r.reason}</td>
											<td className="py-2 text-right tabular-nums whitespace-nowrap">
												{r.n.toLocaleString()} <span className="text-muted-foreground">({Math.round((r.n / unknowns.total) * 100)}%)</span>
											</td>
											<td className="py-2 pl-4 text-muted-foreground">
												{r.domains.map((d) => `${d.domain} (${d.count})`).join(", ")}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</CardContent>
					)}
				</Card>
			</div>
			<Card className="mt-4">
				<CardHeader>
					<CardTitle>Accuracy from bounce reports</CardTitle>
					<CardDescription>
						{accuracyHeadline(accuracy) || "What users reported after sending, compared with the result each address got. Users report on the Report bounces page."}
					</CardDescription>
				</CardHeader>
				<CardContent><AccuracyTable rows={accuracy} /></CardContent>
			</Card>
		</>
	);
}

const MARKS: Record<SelfCheck["status"], { label: string; className: string; symbol: string }> = {
	ok: { label: "OK", className: "bg-safe", symbol: "✓" },
	skipped: { label: "Not checked", className: "bg-unknown", symbol: "–" },
	warn: { label: "Warning", className: "bg-risky", symbol: "!" },
	fail: { label: "Problem", className: "bg-invalid", symbol: "✕" },
};

function CheckMark({ status }: { status: SelfCheck["status"] }) {
	const m = MARKS[status] ?? MARKS.skipped;
	return (
		<span
			title={m.label}
			aria-label={m.label}
			className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-2xs font-bold text-background", m.className)}
		>
			{m.symbol}
		</span>
	);
}
