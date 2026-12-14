import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { googleConnection } from "@/db/app-schema";
import { DRIVE_FILE_SCOPE, GoogleApiError, refreshAccessToken, revokeToken } from "@/lib/google-api";
import type { GoogleSheetsClient } from "@/lib/google-oauth";
import { open, seal } from "@/lib/secret-box";

/**
 * Google Sheets import and write-back need the OAuth client (shared with
 * Google sign-in) plus a browser API key and project number for the Picker.
 */
export function googleSheetsConfig(env: NodeJS.ProcessEnv = process.env) {
	const clientId = env.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
	const pickerKey = env.GOOGLE_PICKER_API_KEY?.trim();
	const appId = env.GOOGLE_PROJECT_NUMBER?.trim();
	const siteUrl = env.BETTER_AUTH_URL?.trim().replace(/\/$/, "");
	if (!clientId || !clientSecret || !pickerKey || !appId || !siteUrl || !env.BETTER_AUTH_SECRET) return null;
	return { clientId, clientSecret, pickerKey, appId, redirectUri: `${siteUrl}/api/google/callback` };
}

export async function googleSheetsClient(userId: string): Promise<GoogleSheetsClient> {
	const config = googleSheetsConfig();
	if (!config) return { available: false };
	const connection = await getConnection(userId);
	return { available: true, connected: !!connection, email: connection?.googleEmail ?? null, pickerKey: config.pickerKey, appId: config.appId };
}

export async function getConnection(userId: string) {
	const [row] = await db.select().from(googleConnection).where(eq(googleConnection.userId, userId));
	return row ?? null;
}

export async function saveConnection(userId: string, refreshToken: string, scope: string, googleEmail: string | null) {
	const sealed = seal(refreshToken, process.env.BETTER_AUTH_SECRET!);
	await db.insert(googleConnection).values({ userId, refreshToken: sealed, scope, googleEmail })
		.onConflictDoUpdate({ target: googleConnection.userId, set: { refreshToken: sealed, scope, googleEmail, updatedAt: new Date() } });
}

export async function removeConnection(userId: string) {
	const connection = await getConnection(userId);
	if (!connection) return false;
	await db.delete(googleConnection).where(eq(googleConnection.userId, userId));
	try {
		await revokeToken(open(connection.refreshToken, process.env.BETTER_AUTH_SECRET!));
	} catch {
		// Removing our copy is what matters; revoking at Google is best effort.
	}
	return true;
}

export class GoogleNotConnected extends Error {
	constructor() { super("Connect your Google account first."); }
}

/** A fresh access token for the user's connection; forgets it if Google says access was removed. */
export async function accessTokenFor(userId: string) {
	const config = googleSheetsConfig();
	const connection = await getConnection(userId);
	if (!config || !connection) throw new GoogleNotConnected();
	if (!connection.scope.split(" ").includes(DRIVE_FILE_SCOPE)) throw new GoogleNotConnected();
	try {
		const token = await refreshAccessToken({ clientId: config.clientId, clientSecret: config.clientSecret, refreshToken: open(connection.refreshToken, process.env.BETTER_AUTH_SECRET!) });
		return token;
	} catch (err) {
		if (err instanceof GoogleApiError && err.reason === "invalid_grant") {
			await db.delete(googleConnection).where(eq(googleConnection.userId, userId));
			throw new GoogleNotConnected();
		}
		throw err;
	}
}
