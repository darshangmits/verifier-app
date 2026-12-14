import { and, desc, eq, gte, ilike, lt, type SQL } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/app-shell";
import { NativeSelect } from "@/components/app/native-select";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/db";
import { activity } from "@/db/app-schema";
import { user } from "@/db/auth-schema";
import { requireAdmin } from "@/lib/session";
import { LocalTime } from "@/components/local-time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Activity log" };

const TYPES = [
	"signup", "email_verified", "login", "password_reset", "two_factor_enabled", "two_factor_disabled", "backup_codes_regenerated", "single_check", "bulk_job_created", "job_paused", "job_resumed", "job_cancelled", "job_recheck", "delivery_reported", "google_connected", "google_disconnected", "account_deleted",
	"admin_set_cap", "admin_suspend", "admin_unsuspend", "admin_set_role", "admin_delete_user", "admin_reset_two_factor", "super_admin_bootstrap",
];
const PAGE = 100;

export default async function ActivityPage({ searchParams }: PageProps<"/admin/activity">) {
	await requireAdmin();
	const sp = await searchParams;
	const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
	const type = str("type"), status = str("status"), who = str("user"), from = str("from"), to = str("to");
	const page = Math.max(0, Number(str("page")) || 0);

	const where: SQL[] = [];
	if (TYPES.includes(type)) where.push(eq(activity.type, type));
	if (status === "ok" || status === "failed") where.push(eq(activity.status, status));
	if (who) where.push(ilike(user.email, `%${who}%`));
	if (/^\d{4}-\d{2}-\d{2}$/.test(from)) where.push(gte(activity.createdAt, new Date(from + "T00:00:00")));
	if (/^\d{4}-\d{2}-\d{2}$/.test(to)) where.push(lt(activity.createdAt, new Date(new Date(to + "T00:00:00").getTime() + 86_400_000)));

	const rows = await db
		.select({ a: activity, email: user.email, name: user.name })
		.from(activity)
		.leftJoin(user, eq(user.id, activity.userId))
		.where(where.length ? and(...where) : undefined)
		.orderBy(desc(activity.createdAt))
		.limit(PAGE + 1)
		.offset(page * PAGE);
	const hasMore = rows.length > PAGE;
	const qs = (p: number) => new URLSearchParams({ ...Object.fromEntries(Object.entries({ type, status, user: who, from, to }).filter(([, v]) => v)), page: String(p) }).toString();

	return (
		<>
			<PageHeader title="Activity log" description="Sign-ups, logins, checks and admin changes across the platform." />
			<form className="mb-3 flex flex-wrap items-end gap-2 text-sm">
				<NativeSelect name="type" defaultValue={type} className="h-9" aria-label="Activity type">
					<option value="">All activity</option>
					{TYPES.map((t) => <option key={t} value={t}>{t.replaceAll("_", " ")}</option>)}
				</NativeSelect>
				<NativeSelect name="status" defaultValue={status} className="h-9" aria-label="Status">
					<option value="">Any status</option>
					<option value="ok">OK</option>
					<option value="failed">Failed</option>
				</NativeSelect>
				<Input name="user" type="search" defaultValue={who} placeholder="User email…" className="h-9 w-full sm:w-48" aria-label="User email" />
				<label className="flex items-center gap-1.5 text-muted-foreground">From <Input type="date" name="from" defaultValue={from} className="h-9 w-auto" /></label>
				<label className="flex items-center gap-1.5 text-muted-foreground">To <Input type="date" name="to" defaultValue={to} className="h-9 w-auto" /></label>
				<Button type="submit" size="lg">Filter</Button>
				<Link href="/admin/activity" className="px-2 py-2 text-muted-foreground hover:text-foreground">Reset</Link>
			</form>
			<Card className="py-0">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead className="pl-4">When</TableHead>
							<TableHead className="hidden sm:table-cell">User</TableHead>
							<TableHead>Activity</TableHead>
							<TableHead className="hidden sm:table-cell">Status</TableHead>
							<TableHead className="hidden pr-4 md:table-cell">Details</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{rows.slice(0, PAGE).map(({ a, email, name }) => (
							<TableRow key={a.id}>
								<TableCell className="pl-4 text-xs whitespace-nowrap text-muted-foreground"><LocalTime value={a.createdAt} /></TableCell>
								<TableCell className="hidden sm:table-cell">{a.userId ? <Link href={`/admin/users/${a.userId}`} className="hover:underline">{name}<span className="block text-xs text-muted-foreground">{email}</span></Link> : "—"}</TableCell>
								<TableCell className="pr-4 sm:pr-2">
									{a.type.replaceAll("_", " ")}
									{a.status !== "ok" && <span className="text-destructive sm:hidden"> · {a.status}</span>}
									{/* Narrow screens: who, under the activity. */}
									{a.userId && <Link href={`/admin/users/${a.userId}`} className="block max-w-[50vw] truncate text-xs text-muted-foreground hover:underline sm:hidden">{email}</Link>}
								</TableCell>
								<TableCell className={cn("hidden sm:table-cell", a.status === "ok" ? "text-muted-foreground" : "text-destructive")}>{a.status}</TableCell>
								<TableCell className="hidden max-w-md truncate pr-4 font-mono text-xs text-muted-foreground md:table-cell">{Object.keys(a.meta).length ? JSON.stringify(a.meta) : ""}</TableCell>
							</TableRow>
						))}
						{!rows.length && <TableRow><TableCell colSpan={5} className="p-8 text-center text-muted-foreground">Nothing matches these filters.</TableCell></TableRow>}
					</TableBody>
				</Table>
			</Card>
			<div className="mt-3 flex justify-between text-sm">
				{page > 0 ? <Link href={`?${qs(page - 1)}`} className="text-muted-foreground hover:text-foreground">← Newer</Link> : <span />}
				{hasMore && <Link href={`?${qs(page + 1)}`} className="text-muted-foreground hover:text-foreground">Older →</Link>}
			</div>
		</>
	);
}
