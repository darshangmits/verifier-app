/** Keep both password and OAuth return URLs on this website. */
export function safeAuthRedirect(value: unknown) {
	if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")
		|| value.includes("\\") || [...value].some(char => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)) return "/dashboard";
	const base = "https://local.invalid";
	try {
		const url = new URL(value, base);
		return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : "/dashboard";
	} catch {
		return "/dashboard";
	}
}

/** Show useful messages without reflecting provider-supplied error descriptions. */
export function googleSignInError(value: unknown): string | null {
	if (typeof value !== "string" || !value) return null;
	switch (value.toLowerCase()) {
		case "access_denied":
			return "Google sign-in was cancelled. Try again or use your email and password.";
		case "account_not_linked":
			return "An account already uses this email. Sign in with your password and confirm your email first, then try Google again.";
		case "email_not_verified":
			return "Please confirm your email before signing in. Check your inbox for a confirmation link.";
		case "banned_user":
			return "This account is suspended. Contact the site owner.";
		case "state_mismatch":
		case "state_not_found":
			return "Your sign-in request expired. Please try Google again from this page.";
		default:
			return "Google sign-in could not be completed. Please try again or use your email and password.";
	}
}
