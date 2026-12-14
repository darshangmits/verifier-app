// Shared by the connect and callback routes.

export const STATE_COOKIE = "gs_oauth";
const RETURN_PATHS = ["/dashboard/bulk", "/dashboard/account"] as const;

/** Only pages that expect the `google=` notice can be returned to. */
export function safeReturnPath(path: string | null | undefined): string {
	return RETURN_PATHS.find((p) => p === path) ?? "/dashboard/account";
}

export function stateCookieValue(state: string, userId: string, returnTo: string) {
	// encodeURIComponent always escapes "|", so it can't appear inside a part.
	return [state, userId, returnTo].map(encodeURIComponent).join("|");
}

export function parseStateCookie(value: string | undefined) {
	try {
		const [state, userId, returnTo] = (value ?? "").split("|").map((p) => decodeURIComponent(p));
		return state && userId ? { state, userId, returnTo: safeReturnPath(returnTo) } : null;
	} catch {
		return null;
	}
}

/** What the browser needs to show the Google buttons and open the Picker. */
export type GoogleSheetsClient = { available: false } | { available: true; connected: boolean; email: string | null; pickerKey: string; appId: string };

/** Messages for the `?google=` notice after returning from Google. */
export const GOOGLE_NOTICES: Record<string, { ok: boolean; text: string }> = {
	connected: { ok: true, text: "Google connected. You can now choose sheets from Google Drive." },
	denied: { ok: false, text: "Google access wasn't allowed, so nothing was connected." },
	scope: { ok: false, text: "Google didn't grant access to the files you choose. Connect again and leave the Google Drive box ticked." },
	expired: { ok: false, text: "The Google connection timed out. Please try again." },
	error: { ok: false, text: "Couldn't connect Google. Please try again." },
	unavailable: { ok: false, text: "Google Sheets isn't set up on this site yet." },
};
