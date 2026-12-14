import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { EMAIL_RE, cleanEmail } from "@/lib/precheck";

export type DeliveryOutcome = "bounced" | "delivered";
export const MAX_REPORT_EMAILS = 5000;

/**
 * Saves what happened when the user sent to these addresses, with the verdict
 * we last gave each one, so accuracy can be measured. Reporting an address
 * again replaces its earlier report.
 */
export async function recordDeliveryReports(userId: string, input: string[], outcome: DeliveryOutcome) {
	const emails = [...new Set(input.map((e) => cleanEmail(e).toLowerCase()).filter((e) => EMAIL_RE.test(e)))];
	if (!emails.length) return { saved: 0, matched: 0, ignored: input.length };
	const rows = await db.execute<{ saved: number; matched: number }>(sql`
		WITH input AS (SELECT DISTINCT jsonb_array_elements_text(${JSON.stringify(emails)}::jsonb) AS email),
		latest AS (
			SELECT DISTINCT ON (lower(t.email)) lower(t.email) AS email, t.reachable, t.finished_at
			FROM task t
			WHERE t.user_id = ${userId} AND t.status = 'done' AND lower(t.email) IN (SELECT email FROM input)
			ORDER BY lower(t.email), t.finished_at DESC NULLS LAST
		),
		saved AS (
			INSERT INTO delivery_report (user_id, email, outcome, verdict, checked_at)
			SELECT ${userId}, i.email, ${outcome}, l.reachable, l.finished_at
			FROM input i LEFT JOIN latest l ON l.email = i.email
			ON CONFLICT (user_id, email) DO UPDATE SET outcome = EXCLUDED.outcome, verdict = EXCLUDED.verdict,
				checked_at = EXCLUDED.checked_at, created_at = now()
			RETURNING verdict
		)
		SELECT count(*)::int AS saved, count(verdict)::int AS matched FROM saved`);
	const { saved, matched } = rows.rows[0] ?? { saved: 0, matched: 0 };
	return { saved, matched, ignored: input.length - emails.length };
}

/**
 * Reports per verdict and outcome; `userId` null means the whole platform.
 * A "safe" address that bounced, or an "invalid" one that was delivered, was a wrong answer.
 */
export async function deliveryAccuracy(userId: string | null) {
	const rows = await db.execute<{ verdict: string; bounced: number; delivered: number }>(sql`
		SELECT coalesce(verdict, 'unchecked') AS verdict,
			count(*) FILTER (WHERE outcome = 'bounced')::int AS bounced,
			count(*) FILTER (WHERE outcome = 'delivered')::int AS delivered
		FROM delivery_report
		${userId ? sql`WHERE user_id = ${userId}` : sql``}
		GROUP BY 1`);
	const by = Object.fromEntries(rows.rows.map((r) => [r.verdict, { bounced: r.bounced, delivered: r.delivered }]));
	const order = ["safe", "risky", "invalid", "unknown", "unchecked"] as const;
	return order.map((verdict) => ({ verdict, bounced: by[verdict]?.bounced ?? 0, delivered: by[verdict]?.delivered ?? 0 }));
}
