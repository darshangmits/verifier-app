import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { Client } from "pg";

// Match `next start`'s env-file precedence; existing process variables still win.
const { loadedEnvFiles } = loadEnvConfig(process.cwd(), false);

async function main() {
	const email = process.argv[2]?.trim().toLowerCase();
	if (!email || !email.includes("@") || process.argv.length !== 3) {
		throw new Error("Run: npm run auth:diagnose -- your-login-email@example.com");
	}
	if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured.");
	const url = new URL(process.env.DATABASE_URL);
	const authPackage = JSON.parse(readFileSync(resolve("node_modules/better-auth/package.json"), "utf8"));
	console.log(JSON.stringify({
		betterAuthVersion: authPackage.version,
		nodeVersion: process.version,
		envFiles: loadedEnvFiles.map((file) => file.path),
		authOrigin: process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : null,
		// Compare environments without printing the connection string or credentials.
		databaseTarget: createHash("sha256").update(`${url.hostname}:${url.port || "5432"}${url.pathname}`).digest("hex").slice(0, 16),
	}, null, 2));

	const client = new Client({
		connectionString: process.env.DATABASE_URL,
		connectionTimeoutMillis: 5000,
		statement_timeout: 5000,
		options: "-c default_transaction_read_only=on",
	});
	try {
		await client.connect();
		await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
		const { rows } = await client.query(`
			SELECT u.email = $1 AS exact_email_match, u.email_verified, u.banned,
				(SELECT count(*)::int FROM account a WHERE a.user_id = u.id) AS linked_accounts,
				(SELECT count(*)::int FROM account a WHERE a.user_id = u.id
					AND a.provider_id = 'credential') AS password_accounts,
				(SELECT count(*)::int FROM account a WHERE a.user_id = u.id
					AND a.provider_id = 'credential' AND a.account_id = u.id) AS valid_password_accounts,
				(SELECT count(*)::int FROM account a WHERE a.user_id = u.id
					AND a.provider_id = 'credential' AND a.account_id = u.id
					AND coalesce(a.password, '') <> '') AS passwords_present,
				(SELECT max(a.updated_at) FROM account a WHERE a.user_id = u.id
					AND a.provider_id = 'credential') AS password_account_updated_at,
				(SELECT max(a.created_at) FROM activity a WHERE a.user_id = u.id
					AND a.type = 'password_reset') AS last_password_reset
			FROM "user" u WHERE lower(btrim(u.email)) = $1
		`, [email]);
		console.log(JSON.stringify({ matchingUsers: rows.length, accounts: rows }, null, 2));
		if (!rows.length) {
			console.log("No matching user in this database. Compare the web process's database configuration and login address.");
		} else if (rows.length !== 1 || !rows[0].exact_email_match) {
			console.log("The stored email is not a unique normalized match. Review the user records before changing them.");
		} else if (rows[0].valid_password_accounts !== 1 || rows[0].passwords_present !== 1) {
			console.log("The user exists, but its password account is missing, duplicated, mislinked or has no password. Review account data before repair.");
		} else {
			console.log("The email and password-account link look consistent. Compare this environment with the running web process; this check does not verify the password.");
		}
		await client.query("ROLLBACK");
		console.log("Read-only check complete. No passwords, hashes, tokens or connection strings were printed.");
	} finally {
		await client.end();
	}
}

main().catch((error: unknown) => {
	// Database errors can include connection details; only print a safe error code.
	const code = error && typeof error === "object" && "code" in error ? String(error.code) : null;
	console.error(code ? `Auth diagnostic failed (${code}). Check database access and migrations.` :
		"Auth diagnostic failed. Run from the app folder with a login email and valid DATABASE_URL / BETTER_AUTH_URL settings.");
	process.exitCode = 1;
});
