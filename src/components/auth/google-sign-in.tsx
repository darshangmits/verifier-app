"use client";

import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function GoogleSignIn({ callbackURL, errorCallbackURL, pending, disabled, onPendingChange, onError }: {
	callbackURL: string;
	errorCallbackURL: string;
	pending: boolean;
	disabled: boolean;
	onPendingChange: (pending: boolean) => void;
	onError: (message: string | null) => void;
}) {
	async function signIn() {
		onError(null);
		onPendingChange(true);
		try {
			const { data, error } = await authClient.signIn.social({
				provider: "google", callbackURL, errorCallbackURL,
			});
			if (error || !data?.url) {
				onError("Google sign-in is unavailable right now. Please try again or use your email and password.");
				onPendingChange(false);
			}
			// Better Auth's client follows the provider URL on success.
		} catch {
			onError("Could not connect. Check your internet connection and try again.");
			onPendingChange(false);
		}
	}

	return (
		<>
			<Button type="button" variant="outline" disabled={disabled} onClick={signIn} aria-busy={pending}
				className="h-10 w-full gap-3 border-[#747775] bg-white text-[#1f1f1f] hover:bg-[#f2f2f2] hover:text-[#1f1f1f] dark:bg-white dark:text-[#1f1f1f] dark:hover:bg-[#f2f2f2]">
				<svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0">
					<path fill="#4285F4" d="M21.6 12.227c0-.709-.064-1.39-.182-2.045H12v3.868h5.382a4.6 4.6 0 0 1-1.995 3.018v2.51h3.232c1.89-1.74 2.981-4.304 2.981-7.35Z" />
					<path fill="#34A853" d="M12 22c2.7 0 4.964-.895 6.619-2.422l-3.232-2.51c-.895.6-2.04.955-3.387.955-2.605 0-4.81-1.76-5.596-4.123H3.063v2.591A10 10 0 0 0 12 22Z" />
					<path fill="#FBBC05" d="M6.404 13.9A6.01 6.01 0 0 1 6.09 12c0-.659.113-1.3.314-1.9V7.509H3.063A10 10 0 0 0 2 12c0 1.614.386 3.141 1.063 4.491L6.404 13.9Z" />
					<path fill="#EA4335" d="M12 5.977c1.468 0 2.786.505 3.823 1.496l2.868-2.869C16.96 2.991 14.695 2 12 2a10 10 0 0 0-8.937 5.509L6.404 10.1C7.19 7.736 9.395 5.977 12 5.977Z" />
				</svg>
				{pending ? "Connecting to Google…" : "Continue with Google"}
			</Button>
			<div className="flex items-center gap-3 text-xs text-muted-foreground">
				<span className="h-px flex-1 bg-border" />or use email<span className="h-px flex-1 bg-border" />
			</div>
		</>
	);
}
