import { and, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/app-shell";
import { StatusBadge } from "@/components/app/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { job, task } from "@/db/app-schema";
import { rowStatus, summarize } from "@/lib/results";
import { requireUser } from "@/lib/session";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QuickList } from "./quick-list";
import { SingleCheck } from "./single-check";
import { LocalTime } from "@/components/local-time";

export const metadata: Metadata = { title: "Single check" };

export default async function VerifyPage() {
	const user = await requireUser();
	const recent = await db
		.select({ t: task, createdAt: job.createdAt, jobId: job.id })
		.from(task)
		.innerJoin(job, eq(job.id, task.jobId))
		.where(and(eq(task.userId, user.id), eq(job.kind, "single")))
		.orderBy(desc(job.createdAt))
		.limit(10);

	return (
		<>
			<PageHeader title="Single check" description="Check one address, or paste a few. Nothing is sent to them." />
			<Tabs defaultValue="one">
				<TabsList>
					<TabsTrigger value="one">One address</TabsTrigger>
					<TabsTrigger value="several">Several addresses</TabsTrigger>
				</TabsList>
				<TabsContent value="one"><SingleCheck /></TabsContent>
				<TabsContent value="several"><QuickList /></TabsContent>
			</Tabs>
			<Card className="mt-6">
				<CardHeader>
					<CardTitle>Recent checks</CardTitle>
				</CardHeader>
				<CardContent className="px-0">
					{recent.length ? (
						<ul className="divide-y">
							{recent.map(({ t, createdAt, jobId }) => {
								const status = rowStatus(t.status, t.reachable);
								return (
									<li key={t.id}>
										<Link href={`/dashboard/jobs/${jobId}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
											<StatusBadge status={status} />
											<span className="min-w-0 truncate font-medium">{t.email}</span>
											<span className="hidden min-w-0 flex-1 truncate text-sm text-muted-foreground md:block">
												{summarize(t.email, status, t.result, t.skipReason).reason}
											</span>
											<LocalTime value={createdAt} className="ml-auto whitespace-nowrap text-xs text-muted-foreground" />
										</Link>
									</li>
								);
							})}
						</ul>
					) : (
						<p className="px-4 text-sm text-muted-foreground">Your checks will appear here.</p>
					)}
				</CardContent>
			</Card>
		</>
	);
}
