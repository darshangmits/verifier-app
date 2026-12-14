// Encrypts stored OAuth refresh tokens. Shared by the website and the
// dispatcher, so it only uses node:crypto and takes the secret explicitly.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

function key(secret: string) {
	if (!secret || secret.length < 16) throw new Error("BETTER_AUTH_SECRET must be set (at least 16 characters) to store Google tokens.");
	return Buffer.from(hkdfSync("sha256", secret, "verifier-app", "google-sheets-refresh-token", 32));
}

/** AES-256-GCM; the result is `v1.<iv>.<tag>.<ciphertext>` in base64url. */
export function seal(plain: string, secret: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
	const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function open(sealed: string, secret: string): string {
	const [version, iv, tag, data] = sealed.split(".");
	if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognised token format.");
	const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
	decipher.setAuthTag(Buffer.from(tag, "base64url"));
	return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
