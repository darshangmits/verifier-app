"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";

export function SignupForm({ googleEnabled, initialError }: { googleEnabled: boolean; initialError: string | null }) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(initialError);
	const [pending, setPending] = useState<"email" | "google" | null>(null);

	async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = new FormData(e.currentTarget);
		const email = String(form.get("email")).trim();
		if (pending) return;
		setPending("email");
		setError(null);
		const { error } = await authClient.signUp.email({
			name: String(form.get("name")).trim(),
			email,
			password: String(form.get("password")),
			callbackURL: "/dashboard",
		});
		if (error) {
			setPending(null);
			setError(
				error.code === "PASSWORD_TOO_SHORT"
					? "Use at least 8 characters for your password."
					: error.message || "Could not create the account. Please try again.",
			);
			return;
		}
		router.push(`/verify-email?email=${encodeURIComponent(email)}`);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">Create your free account</CardTitle>
				<CardDescription>Verify up to 2,000 email addresses a day, free.</CardDescription>
			</CardHeader>
			<form onSubmit={onSubmit}>
				<CardContent className="grid gap-4">
					<FormError message={error} />
					{googleEnabled && <GoogleSignIn callbackURL="/dashboard" errorCallbackURL="/signup"
						pending={pending === "google"} disabled={!!pending} onError={setError}
						onPendingChange={(busy) => setPending(busy ? "google" : null)} />}
					<Field id="name" label="Name" autoComplete="name" required autoFocus />
					<Field id="email" label="Email" type="email" autoComplete="email" required />
					<Field id="password" label="Password" type="password" autoComplete="new-password" minLength={8} required />
					<p className="-mt-2 text-xs text-muted-foreground">At least 8 characters.</p>
				</CardContent>
				<CardFooter className="mt-6 flex-col gap-3">
					<Button type="submit" className="h-10 w-full" disabled={!!pending}>
						{pending === "email" ? "Creating account…" : "Sign up"}
					</Button>
					<p className="text-sm text-muted-foreground">
						Already have an account?{" "}
						<Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
							Log in
						</Link>
					</p>
				</CardFooter>
			</form>
		</Card>
	);
}
