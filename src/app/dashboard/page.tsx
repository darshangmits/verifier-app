import { desc, eq } from "drizzle-orm";
import { ArrowRight, Download, FileSpreadsheet, History, MailSearch } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/app-shell";
import { EmptyState } from "@/components/app/feedback";
import { JobStatusText } from "@/components/app/job-status";
import { SummaryBar } from "@/components/app/status";
import { VolumeChart } from "@/components/app/volume-chart";
import { StatTile, StatTiles, StepNumber } from "@/components/app/stat-tile";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { job } from "@/db/app-schema";
import { getUsage, jobCounts } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { dailyVolume, resultTotals } from "@/lib/stats";
import { cn } from "@/lib/utils";
import { LocalTime } from "@/components/local-time";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage() {
	const user = await requireUser();
	const [usage, totals, volume, recent] = await Promise.all([
		getUsage(user.id),
		resultTotals(user.id),
		dailyVolume(user.id, 14),
		db.select().from(job).where(eq(job.userId, user.id)).orderBy(desc(job.createdAt)).limit(6),
	]);
	const recentCounts = await Promise.all(recent.map((j) => jobCounts(j.id)));
	const checked = (totals.safe ?? 0) + (totals.risky ?? 0) + (totals.invalid ?? 0) + (totals.unknown ?? 0);

	const share = (n: number) => (checked ? `${Math.round((100 * n) / checked)}% of checked` : "—");

	return (
		<>
			<PageHeader
				title={`Hi, ${user.name.split(" ")[0]}`}
				description="Check whether email addresses exist before you send to them."
				actions={
					<>
						<Link href="/dashboard/verify" className={cn(buttonVariants({ variant: "outline" }), "h-9")}>
							<MailSearch /> Single check
						</Link>
						<Link href="/dashboard/bulk" className={cn(buttonVariants(), "h-9")}>
							<FileSpreadsheet /> Bulk check
						</Link>
					</>
				}
			/>

			{!recent.length && <GetStarted />}

			<StatTiles>
				<StatTile label="Checked today" value={usage.used} sub={`of ${usage.cap.toLocaleString("en-US")} free per day`} />
				<StatTile label="Checked in total" value={checked} sub={`${(totals.skipped ?? 0).toLocaleString("en-US")} more skipped for free`} />
				<StatTile label="Safe" value={totals.safe ?? 0} sub={share(totals.safe ?? 0)} tone={checked ? "safe" : undefined} />
				<StatTile label="Invalid" value={totals.invalid ?? 0} sub={share(totals.invalid ?? 0)} tone={checked ? "invalid" : undefined} />
			</StatTiles>

			<div className="mt-4 grid gap-4 lg:grid-cols-5">
				<Card className="lg:col-span-3">
					<CardHeader>
						<CardTitle>Checks per day</CardTitle>
						<CardDescription>Last 14 days</CardDescription>
					</CardHeader>
					<CardContent>
						<VolumeChart data={volume} />
					</CardContent>
				</Card>
				<Card className="lg:col-span-2">
					<CardHeader>
						<CardTitle>All results</CardTitle>
						<CardDescription>Everything you’ve checked so far</CardDescription>
					</CardHeader>
					<CardContent>
						{checked || totals.skipped ? (
							<SummaryBar counts={totals} />
						) : (
							<p className="text-sm text-muted-foreground">No results yet. Run your first check to see the breakdown here.</p>
						)}
					</CardContent>
				</Card>
			</div>

			<Card className="mt-4">
				<CardHeader>
					<CardTitle>Recent activity</CardTitle>
					<CardDescription>Your latest checks and lists</CardDescription>
					<CardAction>
						<Link href="/dashboard/jobs" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
							All history <ArrowRight className="size-4" />
						</Link>
					</CardAction>
				</CardHeader>
				<CardContent className="px-0">
					{recent.length ? (
						<ul className="divide-y">
							{recent.map((j, i) => (
								<li key={j.id}>
									<Link href={`/dashboard/jobs/${j.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-muted/50">
										<div className="min-w-0 flex-1">
											<div className="truncate font-medium">{j.name}</div>
											<div className="text-xs text-muted-foreground">
												{j.kind === "single" ? "Single check" : `${j.total.toLocaleString()} addresses`} · <LocalTime value={j.createdAt} />
											</div>
										</div>
										<JobStatusText job={j} counts={recentCounts[i]} />
									</Link>
								</li>
							))}
						</ul>
					) : (
						<EmptyState bare icon={History} title="Nothing yet">Your checks and lists will show up here.</EmptyState>
					)}
				</CardContent>
			</Card>
		</>
	);
}

const STEPS = [
	{ title: "Check one address", text: "Type any address to see how a result looks. Nothing is sent to it.", href: "/dashboard/verify", action: "Single check" },
	{ title: "Upload a list", text: "Drop a CSV or Excel file, or pick a Google Sheet. Your other columns stay with each contact.", href: "/dashboard/bulk", action: "Bulk check" },
	{ title: "Download the good ones", text: "Filter by result and download a CSV or Excel file, or copy the usable addresses.", href: "/dashboard/jobs", action: "History" },
];

/** Shown until the first check: what to do, in order, with a sample file to try. */
function GetStarted() {
	return (
		<Card className="mb-4 border-primary/30">
			<CardHeader>
				<CardTitle>Get started in three steps</CardTitle>
				<CardDescription>
					No list handy? Try the sample file: it shows how typos, temporary addresses and duplicates are skipped without using checks.
				</CardDescription>
				<CardAction>
					<a href="/sample-contacts.csv" download className={cn(buttonVariants({ variant: "outline" }), "h-9")}>
						<Download /> Sample CSV
					</a>
				</CardAction>
			</CardHeader>
			<CardContent>
				<ol className="grid gap-4 sm:grid-cols-3">
					{STEPS.map((step, i) => (
						<li key={step.title} className="flex gap-3">
							<StepNumber n={i + 1} />
							<div className="min-w-0">
								<p className="font-medium">{step.title}</p>
								<p className="mt-0.5 text-sm text-muted-foreground">{step.text}</p>
								<Link href={step.href} className="mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
									{step.action} <ArrowRight className="size-3.5" />
								</Link>
							</div>
						</li>
					))}
				</ol>
			</CardContent>
		</Card>
	);
}
