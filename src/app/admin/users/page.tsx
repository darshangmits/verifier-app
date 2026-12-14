import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/app-shell";
import { chipClass } from "@/components/app/stat-tile";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/db";
import { requireAdmin } from "@/lib/session";
import { isAdmin, roleLabel } from "@/lib/roles";
import { UserActions } from "./user-actions";
import { LocalTime } from "@/components/local-time";

export const metadata: Metadata = { title: "Users" };

const TIMEZONE = process.env.APP_TIMEZONE || "UTC";

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
	const me = await requireAdmin();
	const { q, show } = await searchParams;
	const query = typeof q === "string" ? q.trim() : "";
	const filter = show === "suspended" || show === "admins" ? show : "all";
	const today = sql`(now() AT TIME ZONE ${TIMEZONE})::date`;
	const users = (
		await db.execute<{
			id: string; name: string; email: string; email_verified: boolean; role: string | null; banned: boolean | null; two_factor_enabled: boolean | null;
			daily_cap: number; created_at: string; today: number; total: number; last_active: string | null;
		}>(sql`SELECT u.id, u.name, u.email, u.email_verified, u.role, u.banned, u.two_factor_enabled, u.daily_cap, u.created_at,
			coalesce((SELECT d.used FROM daily_usage d WHERE d.user_id = u.id AND d.day = ${today}), 0)::int AS today,
			(SELECT count(*)::int FROM task t WHERE t.user_id = u.id AND t.status = 'done') AS total,
			(SELECT max(t.started_at) FROM task t WHERE t.user_id = u.id) AS last_active
		FROM "user" u
		WHERE (${query} = '' OR u.email ILIKE ${"%" + query + "%"} OR u.name ILIKE ${"%" + query + "%"})
			${filter === "suspended" ? sql`AND u.banned` : filter === "admins" ? sql`AND u.role IN ('admin', 'super_admin')` : sql``}
		ORDER BY u.created_at DESC LIMIT 500`)
	).rows;

	const tab = (key: string, label: string) => (
		<Link
			href={{ pathname: "/admin/users", query: { ...(query && { q: query }), ...(key !== "all" && { show: key }) } }}
			className={chipClass(filter === key)}
			aria-current={filter === key ? "page" : undefined}
		>
			{label}
		</Link>
	);

	return (
		<>
			<PageHeader title="Users" description="Accounts, usage and access. Changes take effect immediately." />
			<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
				<div className="flex gap-1.5">{tab("all", "All")}{tab("suspended", "Suspended")}{tab("admins", "Admins")}</div>
				<form className="w-full sm:w-72">
					{filter !== "all" && <input type="hidden" name="show" value={filter} />}
					<Input name="q" type="search" defaultValue={query} placeholder="Search name or email…" aria-label="Search users" className="h-9" />
				</form>
			</div>
			<Card className="py-0">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead className="pl-4">User</TableHead>
							<TableHead className="hidden md:table-cell">Joined</TableHead>
							<TableHead className="hidden text-right sm:table-cell">Today</TableHead>
							<TableHead className="hidden text-right md:table-cell">Total checked</TableHead>
							<TableHead className="hidden lg:table-cell">Last active</TableHead>
							<TableHead className="hidden pr-4 text-right sm:table-cell">Daily cap · access</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{users.map((u) => (
							<TableRow key={u.id}>
								<TableCell className="pl-4">
									<Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">{u.name}</Link>
									<div className="text-xs text-muted-foreground">
										{u.email}
										{!u.email_verified && " · not confirmed"}
										{isAdmin(u.role) && ` · ${roleLabel(u.role)}`}
										{u.two_factor_enabled && " · 2FA"}
										{u.banned && <span className="text-destructive"> · suspended</span>}
									</div>
									{/* Narrow screens: the hidden columns, under the email. */}
									<div className="text-xs text-muted-foreground tabular-nums md:hidden">
										<span className="sm:hidden">{u.today.toLocaleString("en-US")} today · </span>{u.total.toLocaleString("en-US")} checked in total
									</div>
									<div className="mt-2 sm:hidden [&>div]:justify-start">
										<UserActions id={u.id} cap={u.daily_cap} banned={!!u.banned} role={u.role ?? "user"} twoFactor={!!u.two_factor_enabled} isSelf={u.id === me.id} actorRole={me.role ?? "user"} />
									</div>
								</TableCell>
								<TableCell className="hidden text-xs text-muted-foreground md:table-cell"><LocalTime value={u.created_at} mode="date" /></TableCell>
								<TableCell className="hidden text-right tabular-nums sm:table-cell">{u.today.toLocaleString("en-US")}</TableCell>
								<TableCell className="hidden text-right tabular-nums md:table-cell">{u.total.toLocaleString("en-US")}</TableCell>
								<TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{u.last_active ? <LocalTime value={u.last_active} /> : "—"}</TableCell>
								<TableCell className="hidden pr-4 sm:table-cell">
									<UserActions id={u.id} cap={u.daily_cap} banned={!!u.banned} role={u.role ?? "user"} twoFactor={!!u.two_factor_enabled} isSelf={u.id === me.id} actorRole={me.role ?? "user"} />
								</TableCell>
							</TableRow>
						))}
						{!users.length && (
							<TableRow><TableCell colSpan={6} className="p-8 text-center text-muted-foreground">No users match.</TableCell></TableRow>
						)}
					</TableBody>
				</Table>
			</Card>
		</>
	);
}
