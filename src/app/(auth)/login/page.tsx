import type { Metadata } from "next";
import { googleSignInError, safeAuthRedirect } from "@/lib/auth-navigation";
import { googleSignInEnabled } from "@/lib/google-auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
	const params = await searchParams;
	const next = safeAuthRedirect(params.next);
	const notice = params.reset ? "Your password was changed. Log in with the new one." : params.suspended ? "This account is suspended. Contact the site owner." : null;
	// Set by the Google callback when the account still needs its two-factor code.
	return <LoginForm next={next} notice={notice} googleEnabled={googleSignInEnabled()} initialError={googleSignInError(params.error)}
		twoFactor={params.twoFactor === "1"} />;
}
