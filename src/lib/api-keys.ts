import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { apiKey } from "@/db/app-schema";
import { user } from "@/db/auth-schema";

/** Keys a user can have at once; revoked ones don't count. */
export const MAX_KEYS = 10;
const PREFIX = "ev_";

export class ApiKeyError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** Creates a key and returns it once; only its hash is stored. */
export async function createApiKey(userId: string, name: string) {
	const clean = name.trim().slice(0, 60);
	if (!clean) throw new ApiKeyError("Give the key a name, such as the app that will use it.");
	const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(apiKey)
		.where(and(eq(apiKey.userId, userId), isNull(apiKey.revokedAt)));
	if (n >= MAX_KEYS) throw new ApiKeyError(`You can have up to ${MAX_KEYS} keys. Revoke one you no longer use first.`, 409);
	const key = PREFIX + randomBytes(24).toString("base64url");
	const [row] = await db.insert(apiKey).values({ userId, name: clean, prefix: key.slice(0, 10), hash: hashOf(key) })
		.returning({ id: apiKey.id, name: apiKey.name, prefix: apiKey.prefix, createdAt: apiKey.createdAt });
	return { ...row, key };
}

export async function listApiKeys(userId: string) {
	return db.select({ id: apiKey.id, name: apiKey.name, prefix: apiKey.prefix, createdAt: apiKey.createdAt, lastUsedAt: apiKey.lastUsedAt })
		.from(apiKey)
		.where(and(eq(apiKey.userId, userId), isNull(apiKey.revokedAt)))
		.orderBy(desc(apiKey.createdAt));
}

export async function revokeApiKey(userId: string, id: string) {
	if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiKeyError("Key not found.", 404);
	const [row] = await db.update(apiKey).set({ revokedAt: new Date() })
		.where(and(eq(apiKey.id, id), eq(apiKey.userId, userId), isNull(apiKey.revokedAt)))
		.returning({ id: apiKey.id });
	if (!row) throw new ApiKeyError("Key not found.", 404);
}

/**
 * The owner of a bearer key, or null when the request has none.
 * Throws for a key that is wrong, revoked, or belongs to a suspended or unverified account.
 */
export async function userFromApiKey(req: Request) {
	const header = req.headers.get("authorization") ?? "";
	const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
	if (!match) return null;
	const key = match[1];
	if (!key.startsWith(PREFIX)) throw new ApiKeyError("That API key isn't valid.", 401);
	const [row] = await db
		.select({ keyId: apiKey.id, lastUsedAt: apiKey.lastUsedAt, user })
		.from(apiKey)
		.innerJoin(user, eq(user.id, apiKey.userId))
		.where(and(eq(apiKey.hash, hashOf(key)), isNull(apiKey.revokedAt)));
	if (!row) throw new ApiKeyError("That API key isn't valid or was revoked.", 401);
	if (row.user.banned) throw new ApiKeyError("This account is suspended.", 403);
	if (!row.user.emailVerified) throw new ApiKeyError("Confirm your email address before using the API.", 403);
	// "Last used" is shown to the minute; don't write on every request.
	await db.update(apiKey).set({ lastUsedAt: new Date() })
		.where(and(eq(apiKey.id, row.keyId), or(isNull(apiKey.lastUsedAt), lt(apiKey.lastUsedAt, sql`now() - interval '1 minute'`))));
	return row.user;
}
