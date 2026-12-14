"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";

export function LoginForm({ next, notice, googleEnabled, initialError, twoFactor = false }: {
	next: string; notice: string | null; googleEnabled: boolean; initialError: string | null; twoFactor?: boolean;
}) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(initialError);
	const [pending, setPending] = useState<"email" | "google" | null>(null);
	const [codeStep, setCodeStep] = useState(twoFactor);

	async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = new FormData(e.currentTarget);
		if (pending) return;
		setPending("email");
		setError(null);
		const { data, error } = await authClient.signIn.email({
			email: String(form.get("email")),
			password: String(form.get("password")),
			callbackURL: next,
		});
		if (error) {
			setPending(null);
			if (error.code === "EMAIL_NOT_VERIFIED") {
				setError("Please confirm your email first. We've just sent you a new confirmation link.");
			} else if (error.code === "BANNED_USER") {
				setError("This account is suspended. Contact the site owner if you think this is a mistake.");
			} else if (error.code === "INVALID_EMAIL_OR_PASSWORD") {
				setError("That email and password don't match an account.");
			} else {
				setError(error.message || "Could not log in. Please try again.");
			}
			return;
		}
		if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
			setPending(null);
			setCodeStep(true);
			return;
		}
		router.push(next);
		router.refresh();
	}

	if (codeStep) {
		return <TwoFactorStep next={next} onRestart={(message) => { setCodeStep(false); setError(message); }} />;
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">Log in</CardTitle>
				<CardDescription>{googleEnabled ? "Welcome back. Choose how to log in." : "Welcome back. Enter your email and password."}</CardDescription>
			</CardHeader>
			<form onSubmit={onSubmit}>
				<CardContent className="grid gap-4">
					{notice && <p className="rounded-md bg-muted px-3 py-2 text-sm">{notice}</p>}
					<FormError message={error} />
					{googleEnabled && <GoogleSignIn callbackURL={next} errorCallbackURL={`/login?next=${encodeURIComponent(next)}`}
						pending={pending === "google"} disabled={!!pending} onError={setError}
						onPendingChange={(busy) => setPending(busy ? "google" : null)} />}
					<Field id="email" label="Email" type="email" autoComplete="email" required autoFocus />
					<Field
						id="password"
						label="Password"
						type="password"
						autoComplete="current-password"
						required
						hint={
							<Link href="/forgot-password" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
								Forgot password?
							</Link>
						}
					/>
				</CardContent>
				<CardFooter className="mt-6 flex-col gap-3">
					<Button type="submit" className="h-10 w-full" disabled={!!pending}>
						{pending === "email" ? "Logging in…" : "Log in"}
					</Button>
					<p className="text-sm text-muted-foreground">
						No account yet?{" "}
						<Link href="/signup" className="font-medium text-foreground underline-offset-4 hover:underline">
							Sign up free
						</Link>
					</p>
				</CardFooter>
			</form>
		</Card>
	);
}

/** Second login step for accounts with two-factor authentication. */
function TwoFactorStep({ next, onRestart }: { next: string; onRestart: (message: string | null) => void }) {
	const router = useRouter();
	const [backup, setBackup] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (pending) return;
		const raw = String(new FormData(e.currentTarget).get("code")).trim();
		setPending(true);
		setError(null);
		const { error } = backup
			? await authClient.twoFactor.verifyBackupCode({ code: raw })
			: await authClient.twoFactor.verifyTotp({ code: raw.replace(/\s/g, "") });
		if (error) {
			setPending(false);
			if (error.code === "INVALID_TWO_FACTOR_COOKIE" || error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
				onRestart(error.code === "INVALID_TWO_FACTOR_COOKIE"
					? "Your login timed out. Please log in again."
					: "Too many wrong codes. Please log in again.");
			} else if (error.code === "ACCOUNT_TEMPORARILY_LOCKED") {
				setError("Too many wrong codes. Wait 15 minutes, then try again.");
			} else if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE") {
				setError(backup ? "That backup code isn't valid or was already used." : "That code isn't right. Check your authenticator app and try again.");
			} else {
				setError(error.message || "Could not verify the code. Please try again.");
			}
			return;
		}
		router.push(next);
		router.refresh();
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">Two-factor authentication</CardTitle>
				<CardDescription>
					{backup ? "Enter one of the backup codes you saved when you set up two-factor authentication." : "Enter the 6-digit code from your authenticator app."}
				</CardDescription>
			</CardHeader>
			<form onSubmit={onSubmit}>
				<CardContent className="grid gap-4">
					<FormError message={error} />
					{backup ? (
						<Field key="backup" id="code" label="Backup code" autoComplete="off" autoCapitalize="off" spellCheck={false} required autoFocus />
					) : (
						<Field key="totp" id="code" label="Authentication code" inputMode="numeric" autoComplete="one-time-code"
							pattern="\s*(\d\s*){6}" maxLength={9} placeholder="123456" required autoFocus />
					)}
				</CardContent>
				<CardFooter className="mt-6 flex-col gap-3">
					<Button type="submit" className="h-10 w-full" disabled={pending}>
						{pending ? "Checking…" : "Verify"}
					</Button>
					<button type="button" className="text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={() => { setBackup(!backup); setError(null); }}>
						{backup ? "Use your authenticator app instead" : "Lost your phone? Use a backup code"}
					</button>
					<button type="button" className="text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={() => onRestart(null)}>
						Back to login
					</button>
				</CardFooter>
			</form>
		</Card>
	);
}
