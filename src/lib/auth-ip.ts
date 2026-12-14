/** The reverse proxy must overwrite this header, and the app port must stay private. */
export function authIpOptions(env: NodeJS.ProcessEnv = process.env) {
	const header = (env.AUTH_IP_HEADER || (env.VERCEL ? "x-forwarded-for" : "x-real-ip")).trim().toLowerCase();
	if (!["x-real-ip", "x-forwarded-for", "cf-connecting-ip"].includes(header)) {
		throw new Error("AUTH_IP_HEADER must be x-real-ip, x-forwarded-for, or cf-connecting-ip.");
	}
	// One proxy-owned value, with no fallback to client-supplied headers/chains.
	return { ipAddressHeaders: [header] };
}
