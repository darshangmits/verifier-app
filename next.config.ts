import type { NextConfig } from "next";

// Browser protections for every page and API answer. Scripts aren't limited
// yet: Next.js, the theme script and Google's picker load inline and external
// code, so a script policy needs nonces first.
const securityHeaders = [
	{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
	{ key: "X-Content-Type-Options", value: "nosniff" },
	// Other sites get only our origin, never a full URL such as a /share/<token> link.
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
	{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
	poweredByHeader: false,
	async headers() {
		return [{ source: "/:path*", headers: securityHeaders }];
	},
};

export default nextConfig;
