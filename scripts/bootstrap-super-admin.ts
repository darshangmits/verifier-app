import { loadEnvConfig } from "@next/env";
import { Client } from "pg";

loadEnvConfig(process.cwd(), false);

async function main() {
	const email = process.argv[2]?.trim().toLowerCase();
	if (!email || !email.includes("@") || process.argv.length !== 3) throw new Error("Run: node --import tsx scripts/bootstrap-super-admin.ts your-existing-email@example.com");
	if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
	const client = new Client({ connectionString: process.env.DATABASE_URL });
	try {
		await client.connect();
		await client.query("BEGIN");
		await client.query("SELECT pg_advisory_xact_lock($1)", [7_421_190_003]);
		const { rows: [guard] } = await client.query("SELECT initialized FROM admin_guard WHERE id=1 FOR UPDATE");
		if (!guard) throw new Error("Apply migration 0005_super_admin_guard first.");
		const { rows } = await client.query('SELECT id, role, email_verified, banned FROM "user" WHERE email=$1 FOR UPDATE', [email]);
		if (rows.length !== 1) throw new Error("No unique account matches that exact email. Create and verify your account first.");
		const target = rows[0];
		if (target.banned || !target.email_verified) throw new Error("The initial Super Admin must be active and have a verified email.");
		if (guard.initialized) {
			if (target.role !== "super_admin") throw new Error("A Super Admin is already initialized. Use that account's Admin panel to grant additional roles.");
			console.log("This account is already a Super Admin. No changes made.");
		} else {
			await client.query('UPDATE "user" SET role=$1, updated_at=now() WHERE id=$2', ["super_admin", target.id]);
			await client.query('DELETE FROM session WHERE user_id=$1', [target.id]);
			await client.query("INSERT INTO activity (user_id,type,meta) VALUES ($1,'super_admin_bootstrap',$2)", [target.id, JSON.stringify({ previousRole: target.role })]);
			console.log("Super Admin initialized. Sign in again, then open /admin/users.");
		}
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		await client.end();
	}
}

main().catch(error => {
	// SQL/connection errors can contain credentials or sensitive query parameters.
	console.error(error?.code || error?.cause ? "Super Admin setup failed. Check database access and migration 0005." : error.message);
	process.exitCode = 1;
});
