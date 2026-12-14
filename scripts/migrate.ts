import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

config({ path: process.env.DOTENV_PATH || ".env.local", quiet: true });

async function main() {
	if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
	const client = new Client({ connectionString: process.env.DATABASE_URL });
	try {
		await client.connect();
		// Same session lock as the dispatcher. Backfills must not race with charges/refunds.
		const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [7_421_190_001]);
		if (!rows[0].ok) throw new Error("Stop all dispatchers before running migrations, then retry. Use a direct database connection.");
		await client.query("SELECT set_config('TimeZone', $1, false)", [process.env.APP_TIMEZONE || "UTC"]);
		await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
		console.log("Database migrations applied successfully.");
	} finally {
		await client.end();
	}
}

main().catch((err: Error) => {
	console.error(err.message);
	process.exitCode = 1;
});
