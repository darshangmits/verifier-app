import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { reasonFor } from "@/lib/results";

const TIMEZONE = process.env.APP_TIMEZONE || "UTC";

/** Result totals for finished tasks; `userId` null means the whole platform. */
export async function resultTotals(userId: string | null) {
	const rows = await db.execute<{ status: string; n: number }>(sql`
		SELECT CASE WHEN status = 'done' THEN coalesce(reachable, 'unknown') ELSE status END AS status, count(*)::int AS n
		FROM task
		WHERE status IN ('done', 'skipped') ${userId ? sql`AND user_id = ${userId}` : sql``}
		GROUP BY 1`);
	return Object.fromEntries(rows.rows.map((r) => [r.status, r.n])) as Record<string, number>;
}

/** Checks charged per day for the last `days` days (in APP_TIMEZONE), oldest first, zero-filled. */
export async function dailyVolume(userId: string | null, days = 14) {
	const rows = await db.execute<{ day: string; n: number }>(sql`
		WITH d AS (
			SELECT generate_series(
				(now() AT TIME ZONE ${TIMEZONE})::date - ${days - 1}::int,
				(now() AT TIME ZONE ${TIMEZONE})::date,
				interval '1 day')::date AS day
		)
		SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(sum(u.used), 0)::int AS n
		FROM d
		LEFT JOIN daily_usage u ON u.day = d.day
			${userId ? sql`AND u.user_id = ${userId}` : sql``}
		GROUP BY d.day ORDER BY d.day`);
	return rows.rows;
}

/**
 * Why recent checks ended "unknown", most common first, with the domains each
 * reason hit most. Only the parts of each result that decide the reason are read.
 */
export async function unknownReasons(days = 7, limit = 20_000) {
	const rows = await db.execute<{ email: string; raw: unknown }>(sql`
		SELECT email, jsonb_build_object(
			'error', result->'error', 'syntax', result->'syntax', 'mx', result->'mx', 'smtp', result->'smtp',
			'debug', jsonb_build_object('smtp', jsonb_build_object('probes', jsonb_build_array(result#>'{debug,smtp,probes,-1}')))
		) AS raw
		FROM task
		WHERE status = 'done' AND reachable = 'unknown' AND finished_at >= now() - make_interval(days => ${days})
		ORDER BY finished_at DESC
		LIMIT ${limit}`);
	const byReason = new Map<string, { n: number; domains: Map<string, number> }>();
	for (const { email, raw } of rows.rows) {
		// Strip the variable server text so the same cause groups together.
		const reason = reasonFor("unknown", raw).replace(/: [\s\S]*$/, ":…");
		const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
		const entry = byReason.get(reason) ?? { n: 0, domains: new Map() };
		entry.n++;
		entry.domains.set(domain, (entry.domains.get(domain) ?? 0) + 1);
		byReason.set(reason, entry);
	}
	return {
		total: rows.rows.length,
		reasons: [...byReason].sort((a, b) => b[1].n - a[1].n).map(([reason, { n, domains }]) => ({
			reason, n,
			domains: [...domains].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([domain, count]) => ({ domain, count })),
		})),
	};
}
