import "server-only";

/**
 * Where people can reach the site owner (privacy requests, abuse reports).
 * CONTACT_EMAIL, else the sender address of the site's emails.
 */
export function contactEmail(): string | null {
	const raw = process.env.CONTACT_EMAIL || process.env.MAIL_FROM || process.env.SMTP_USER || "";
	// MAIL_FROM may be "Name <address>".
	const address = raw.match(/<([^>]+)>/)?.[1] ?? raw;
	return /^[^\s@]+@[^\s@]+$/.test(address.trim()) ? address.trim() : null;
}
