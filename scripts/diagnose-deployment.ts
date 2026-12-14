import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { authIpOptions } from "../src/lib/auth-ip";

// Same env-file precedence as next start. Run under the same environment as PM2.
const { loadedEnvFiles } = loadEnvConfig(process.cwd(), false);
const hash = (file: string) => createHash("sha256").update(readFileSync(resolve(file))).digest("hex");

async function main() {
	if (!process.env.DATABASE_URL) throw new Error("Missing database configuration");
	const target = new URL(process.env.DATABASE_URL);
	const journal = JSON.parse(readFileSync(resolve("drizzle/meta/_journal.json"), "utf8")) as {
		entries: { tag: string; when: number }[];
	};
	const client = new Client({
		connectionString: process.env.DATABASE_URL,
		connectionTimeoutMillis: 5000,
		statement_timeout: 10000,
		options: "-c default_transaction_read_only=on",
	});
	try {
		await client.connect();
		await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
		const migrationTable = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present");
		const applied = migrationTable.rows[0].present
			? (await client.query<{ hash: string; created_at: string }>("SELECT hash, created_at FROM drizzle.__drizzle_migrations")).rows : [];
		const migrations = journal.entries.map(entry => ({
			name: entry.tag,
			applied: applied.some(row => Number(row.created_at) === entry.when && row.hash === hash(`drizzle/${entry.tag}.sql`)),
		}));
		const { rows: [queue] } = await client.query(`SELECT
			count(*) FILTER (WHERE t.status='queued')::int AS queued,
			count(*) FILTER (WHERE t.status='running')::int AS running,
			count(*) FILTER (WHERE j.status='cancelled' AND t.status='queued')::int AS cancelled_job_queued,
			count(*) FILTER (WHERE j.status='cancelled' AND t.status='running')::int AS cancelled_job_running
			FROM task t JOIN job j ON j.id=t.job_id WHERE t.status IN ('queued','running')`);
		const { rows: [usage] } = await client.query(`SELECT coalesce(sum(used),0)::bigint AS charged_today
			FROM daily_usage WHERE day=(now() AT TIME ZONE $1)::date`, [process.env.APP_TIMEZONE || "UTC"]);
		const { rows: [index] } = await client.query("SELECT to_regclass('public.task_pending_user_idx') IS NOT NULL AS present");
		const guardTable = await client.query("SELECT to_regclass('public.admin_guard') IS NOT NULL AS present");
		const superAdminGuard = guardTable.rows[0].present
			? (await client.query("SELECT initialized,active_count FROM admin_guard WHERE id=1")).rows[0] ?? null : null;
		const { rows: [heartbeat] } = await client.query(`SELECT updated_at,
			extract(epoch FROM (now()-updated_at))::int AS age_seconds,
			value->>'engineOk' AS engine_ok, value->>'engineCheckedAt' AS engine_checked_at
			FROM setting WHERE key='dispatcher'`);
		await client.query("ROLLBACK");
		console.log(JSON.stringify({
			nodeVersion: process.version,
			envFiles: loadedEnvFiles.map(file => file.path),
			databaseTarget: createHash("sha256").update(`${target.hostname}:${target.port || "5432"}${target.pathname}`).digest("hex").slice(0, 16),
			buildId: existsSync(resolve(".next/BUILD_ID")) ? readFileSync(resolve(".next/BUILD_ID"), "utf8").trim() : null,
			authIpHeader: authIpOptions().ipAddressHeaders[0],
			pendingLimits: { perUser: process.env.MAX_PENDING_PER_USER || "10000", global: process.env.MAX_PENDING_GLOBAL || "100000" },
			sourceHashes: Object.fromEntries(["package-lock.json", "src/lib/jobs.ts", "src/lib/auth-ip.ts", "dispatcher/index.ts"].map(file => [file, hash(file)])),
			migrations, pendingIndexPresent: index.present, superAdminGuard, queue, usage, dispatcher: heartbeat ?? null,
		}, null, 2));
		console.log("Read-only check complete. Source hashes and build ID describe files on disk, not which code a running process has loaded.");
		if (migrations.some(migration => !migration.applied) || !index.present || !superAdminGuard?.initialized || queue.cancelled_job_queued) process.exitCode = 1;
	} finally {
		await client.end();
	}
}

main().catch(() => {
	console.error("Deployment diagnostic failed. Check environment, database access and migrations. No connection details were printed.");
	process.exitCode = 1;
});
