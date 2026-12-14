import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app/app-shell";
import { JobStatusText } from "@/components/app/job-status";
import { SummaryBar } from "@/components/app/status";
import { VolumeChart } from "@/components/app/volume-chart";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { activity, job } from "@/db/app-schema";
import { user } from "@/db/auth-schema";
import { getUsage, jobCounts } from "@/lib/jobs";
import { requireAdmin } from "@/lib/session";
import { roleLabel } from "@/lib/roles";
import { dailyVolume, resultTotals } from "@/lib/stats";
import { LocalTime } from "@/components/local-time";

export const metadata: Metadata = { title: "User" };

export default async function AdminUserPage({ params }: PageProps<"/admin/users/[id]">) {
	await requireAdmin();
	const { id } = await params;
	const [u] = await db.select().from(user).where(eq(user.id, id));
	if (!u) notFound();
	const [usage, totals, volume, jobs, events] = await Promise.all([
		getUsage(u.id),
		resultTotals(u.id),
		dailyVolume(u.id, 30),
		db.select().from(job).where(eq(job.userId, u.id)).orderBy(desc(job.createdAt)).limit(20),
		db.select().from(activity).where(eq(activity.userId, u.id)).orderBy(desc(activity.createdAt)).limit(15),
	]);
	const counts = await Promise.all(jobs.map((j) => jobCounts(j.id)));

	return (
		<>
			<PageHeader
				title={u.name}
				description={`${u.email} · joined ${u.createdAt.toISOString().slice(0, 10)} · ${roleLabel(u.role)}${u.twoFactorEnabled ? " · 2FA on" : ""}${u.banned ? " · suspended" : ""} · ${usage.used.toLocaleString()} of ${usage.cap.toLocaleString()} checks used today`}
				actions={<Link href="/admin/users" className="text-sm text-muted-foreground hover:text-foreground">← All users</Link>}
			/>
			<div className="grid gap-4 lg:grid-cols-5">
				<Card className="lg:col-span-3">
					<CardHeader><CardTitle>Checks per day</CardTitle><CardDescription>Last 30 days</CardDescription></CardHeader>
					<CardContent><VolumeChart data={volume} /></CardContent>
				</Card>
				<Card className="lg:col-span-2">
					<CardHeader><CardTitle>Results</CardTitle></CardHeader>
					<CardContent>{Object.keys(totals).length ? <SummaryBar counts={totals} /> : <p className="text-sm text-muted-foreground">No checks yet.</p>}</CardContent>
				</Card>
			</div>
			<div className="mt-4 grid gap-4 lg:grid-cols-2">
				<Card>
					<CardHeader><CardTitle>Recent checks and lists</CardTitle></CardHeader>
					<CardContent className="px-0">
						<ul className="divide-y">
							{jobs.map((j, i) => (
								<li key={j.id}>
									<Link href={`/dashboard/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
										<div className="min-w-0 flex-1">
											<div className="truncate text-sm font-medium">{j.name}</div>
											<div className="text-xs text-muted-foreground">{j.total.toLocaleString()} · <LocalTime value={j.createdAt} /></div>
										</div>
										<JobStatusText job={j} counts={counts[i]} />
									</Link>
								</li>
							))}
							{!jobs.length && <li className="px-4 text-sm text-muted-foreground">None.</li>}
						</ul>
					</CardContent>
				</Card>
				<Card>
					<CardHeader><CardTitle>Activity</CardTitle></CardHeader>
					<CardContent className="px-0">
						<ul className="divide-y text-sm">
							{events.map((e) => (
								<li key={e.id} className="flex justify-between gap-3 px-4 py-2">
									<span>{e.type.replaceAll("_", " ")}{e.status !== "ok" && <span className="text-destructive"> · {e.status}</span>}</span>
									<LocalTime value={e.createdAt} className="text-xs text-muted-foreground" />
								</li>
							))}
							{!events.length && <li className="px-4 text-muted-foreground">None.</li>}
						</ul>
					</CardContent>
				</Card>
			</div>
		</>
	);
}
