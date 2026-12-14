import "server-only";
import { promises as dns } from "node:dns";

// Whether a domain can receive email, from its MX records. Used to confirm a
// suspected typo: a domain one letter away from a popular provider is only
// skipped when it has no working mail servers.

const LOOKUP_MS = 4_000;
const CACHE_MS = 6 * 60 * 60_000;
const MAX_CACHED = 10_000;
const MAX_LOOKUPS = 200;
const cache = new Map<string, { noMail: boolean; at: number }>();

async function cannotReceiveMail(domain: string): Promise<boolean> {
	try {
		const records = await Promise.race([
			dns.resolveMx(domain),
			new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), LOOKUP_MS)),
		]);
		// A null MX ("." or empty, RFC 7505) or localhost means "accepts no mail".
		return !records.some((r) => r.exchange && r.exchange !== "." && !/^localhost\.?$/i.test(r.exchange));
	} catch (err) {
		const code = (err as { code?: string }).code;
		// No such domain, no MX records, or broken DNS: mail can't be delivered.
		// Anything else is our own resolver failing: don't skip a contact on a guess.
		return code === "ENOTFOUND" || code === "ENODATA" || code === "ESERVFAIL";
	}
}

/**
 * The subset of `domains` confirmed unable to receive email. Domains beyond the
 * lookup limit, or whose lookup failed on our side, are left out.
 */
export async function domainsWithoutMail(domains: Iterable<string>): Promise<Set<string>> {
	const unique = [...new Set([...domains].map((d) => d.toLowerCase()))].slice(0, MAX_LOOKUPS);
	const now = Date.now();
	if (cache.size > MAX_CACHED) cache.clear();
	const results = await Promise.all(unique.map(async (domain) => {
		const hit = cache.get(domain);
		if (hit && now - hit.at < CACHE_MS) return [domain, hit.noMail] as const;
		const noMail = await cannotReceiveMail(domain);
		cache.set(domain, { noMail, at: now });
		return [domain, noMail] as const;
	}));
	return new Set(results.filter(([, noMail]) => noMail).map(([domain]) => domain));
}
