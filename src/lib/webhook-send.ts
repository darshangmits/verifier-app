// Sends webhook calls. Shared by the website (test button, URL checks) and the
// dispatcher (lists finishing), so it only uses node built-ins.
//
// The dispatcher runs next to the engine and other private services, so a
// webhook may only reach public addresses: the host name is resolved once,
// every address is checked, and the connection is pinned to a checked address
// (no DNS rebinding). Redirects aren't followed.
import { createHmac, randomUUID } from "node:crypto";
import { promises as dns } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const BLOCKED = new BlockList();
for (const [net, bits] of [
	["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
	["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
	["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
	// Not ::ffff:0:0/96: BlockList would then match every IPv4 address. Mapped addresses are refused below.
	["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) BLOCKED.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string) {
	const family = isIP(address);
	if (family === 0) return false;
	// IPv4 written as IPv6 (::ffff:127.0.0.1) could hide a private address.
	if (family === 6 && /^::ffff:/i.test(address)) return false;
	return !BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Why a webhook URL can't be used, or null when it's fine. Doesn't look up DNS. */
export function webhookUrlProblem(raw: string): string | null {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return "Enter a full URL, starting with https://.";
	}
	if (url.protocol !== "https:") return "The webhook URL must start with https://.";
	if (url.username || url.password) return "Leave the user name and password out of the URL.";
	if (raw.length > 500) return "Use a URL of 500 characters or fewer.";
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (isIP(host) && !isPublicAddress(host)) return "The webhook URL must be on the public internet.";
	if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return "The webhook URL must be on the public internet.";
	return null;
}

/** Hex HMAC-SHA256 of `<timestamp>.<body>`, sent as `X-Verifier-Signature: sha256=<hex>`. */
export function webhookSignature(secret: string, timestamp: string, body: string) {
	return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export type WebhookResult = { ok: boolean; status: number | null; error: string | null };

/** POSTs `payload` as JSON; any 2xx answer within 10 seconds counts as delivered. */
export async function sendWebhook(rawUrl: string, secret: string, event: string, payload: unknown): Promise<WebhookResult> {
	const problem = webhookUrlProblem(rawUrl);
	if (problem) return { ok: false, status: null, error: problem };
	const url = new URL(rawUrl.trim());
	const host = url.hostname.replace(/^\[|\]$/g, "");
	let address: { address: string; family: number };
	try {
		const all = isIP(host) ? [{ address: host, family: isIP(host) }] : await dns.lookup(host, { all: true, verbatim: true });
		if (!all.length) return { ok: false, status: null, error: `${host} has no address.` };
		if (all.some((a) => !isPublicAddress(a.address))) return { ok: false, status: null, error: `${host} points to a private address.` };
		address = all[0];
	} catch {
		return { ok: false, status: null, error: `Couldn't find ${host}.` };
	}
	const body = JSON.stringify({ event, ...(payload as object) });
	const timestamp = String(Math.floor(Date.now() / 1000));
	return new Promise((resolve) => {
		const req = request(
			{
				method: "POST",
				host,
				servername: isIP(host) ? undefined : host,
				port: url.port || 443,
				path: url.pathname + url.search,
				// Connect only to the address checked above.
				lookup: (_hostname, opts, cb) => {
					if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [address]);
					else cb(null, address.address, address.family);
				},
				headers: {
					"content-type": "application/json",
					"content-length": Buffer.byteLength(body),
					"user-agent": "EmailVerifier-Webhook/1",
					"x-verifier-event": event,
					"x-verifier-delivery": randomUUID(),
					"x-verifier-timestamp": timestamp,
					"x-verifier-signature": `sha256=${webhookSignature(secret, timestamp, body)}`,
				},
				timeout: 10_000,
			},
			(res) => {
				res.resume(); // the answer's body isn't needed
				const status = res.statusCode ?? 0;
				const ok = status >= 200 && status < 300;
				resolve({ ok, status, error: ok ? null : `Answered ${status}${status >= 300 && status < 400 ? " (redirects aren't followed)" : ""}.` });
			},
		);
		req.on("timeout", () => req.destroy(new Error("No answer within 10 seconds.")));
		req.on("error", (err) => resolve({ ok: false, status: null, error: err.message.slice(0, 200) }));
		req.end(body);
	});
}
