import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { History, Search, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/app-shell";
import { EmptyState } from "@/components/app/feedback";
import { chipClass } from "@/components/app/stat-tile";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { db } from "@/db";
import { type JobKind, job, task } from "@/db/app-schema";
import { requireUser } from "@/lib/session";
import { JobsTable } from "./jobs-table";

export const metadata: Metadata = { title: "History" };

const PAGE_SIZE = 50;
const TYPES: { value: string; label: string; kinds: JobKind[] }[] = [
	{ value: "", label: "All", kinds: [] },
	{ value: "single", label: "Single", kinds: ["single"] },
	{ value: "list", label: "Lists", kinds: ["bulk", "api"] },
	{ value: "sheets", label: "Google Sheets", kinds: ["sheets"] },
];

export default async function JobsPage({ searchParams }: PageProps<"/dashboard/jobs">) {
	const user = await requireUser();
	const params = await searchParams;
	const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
	const type = TYPES.find((t) => t.value === params.type) ?? TYPES[0];
	const href = (over: { page?: number; type?: string }) => {
		const sp = new URLSearchParams();
		if (q) sp.set("q", q);
		const t = over.type ?? type.value;
		if (t) sp.set("type", t);
		if (over.page && over.page > 1) sp.set("page", String(over.page));
		const s = sp.toString();
		return `/dashboard/jobs${s ? `?${s}` : ""}`;
	};
	const where = and(
		eq(job.userId, user.id),
		type.kinds.length ? inArray(job.kind, type.kinds) : undefined,
		// Match the text literally: escape LIKE's wildcards.
		q ? ilike(job.name, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined,
	);
	const requestedPage = typeof params.page === "string" && /^[1-9]\d*$/.test(params.page) ? Number(params.page) : 1;
	const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(job).where(where);
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const page = Number.isSafeInteger(requestedPage) ? Math.min(requestedPage, pages) : 1;
	const offset = (page - 1) * PAGE_SIZE;
	const jobs = await db
		.select()
		.from(job)
		.where(where)
		.orderBy(desc(job.createdAt), desc(job.id))
		.limit(PAGE_SIZE)
		.offset(offset);
	// Only count results for the jobs on this page.
	const tallies = jobs.length
		? await db
				.select({
					jobId: task.jobId,
					status: sql<string>`CASE WHEN ${task.status} = 'done' THEN coalesce(${task.reachable}, 'unknown') ELSE ${task.status} END`,
					n: sql<number>`count(*)::int`,
				})
				.from(task)
				.where(and(eq(task.userId, user.id), inArray(task.jobId, jobs.map((j) => j.id))))
				.groupBy(task.jobId, sql`2`)
		: [];
	const counts: Record<string, Record<string, number>> = {};
	for (const t of tallies) counts[t.jobId] = { ...counts[t.jobId], [t.status]: t.n };
	const filtered = !!q || !!type.value;

	return (
		<>
			<PageHeader title="History" description="Every check and list you've run. Results are kept so you can download them again." />
			{(jobs.length > 0 || filtered) && (
				<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
					<nav className="flex flex-wrap gap-1.5" aria-label="Filter by type">
						{TYPES.map((t) => (
							<Link
								key={t.value}
								href={href({ type: t.value })}
								aria-current={t.value === type.value ? "page" : undefined}
								className={chipClass(t.value === type.value)}
							>
								{t.label}
							</Link>
						))}
					</nav>
					<form action="/dashboard/jobs" className="relative w-full sm:w-64" role="search">
						{type.value && <input type="hidden" name="type" value={type.value} />}
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
						<Input name="q" type="search" defaultValue={q} placeholder="Search by name…" className="h-9 pl-8" aria-label="Search history by name" />
					</form>
				</div>
			)}
			{jobs.length ? (
				<Card className="py-0">
					<JobsTable jobs={jobs} counts={counts} />
					<div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
						<p className="text-muted-foreground tabular-nums">
							Showing {(offset + 1).toLocaleString("en-US")}–{(offset + jobs.length).toLocaleString("en-US")} of {total.toLocaleString("en-US")}
						</p>
						<nav aria-label="History pagination" className="flex items-center gap-2">
							{page > 1 ? (
								<Link href={href({ page: page - 1 })} prefetch={false} className={buttonVariants({ variant: "outline", size: "sm" })}>Previous</Link>
							) : (
								<button type="button" disabled className={buttonVariants({ variant: "outline", size: "sm" })}>Previous</button>
							)}
							<span className="text-muted-foreground tabular-nums">Page {page.toLocaleString("en-US")} of {pages.toLocaleString("en-US")}</span>
							{page < pages ? (
								<Link href={href({ page: page + 1 })} prefetch={false} className={buttonVariants({ variant: "outline", size: "sm" })}>Next</Link>
							) : (
								<button type="button" disabled className={buttonVariants({ variant: "outline", size: "sm" })}>Next</button>
							)}
						</nav>
					</div>
				</Card>
			) : filtered ? (
				<EmptyState icon={SearchX} title="Nothing matches" actions={<Link href="/dashboard/jobs" className={buttonVariants({ variant: "outline" })}>Show everything</Link>}>
					Try another name or type.
				</EmptyState>
			) : (
				<EmptyState
					icon={History}
					title="No checks yet"
					actions={<>
						<Link href="/dashboard/verify" className={buttonVariants({ variant: "outline" })}>Single check</Link>
						<Link href="/dashboard/bulk" className={buttonVariants()}>Bulk check</Link>
					</>}
				>
					Start with one address or upload a list.
				</EmptyState>
			)}
		</>
	);
}
