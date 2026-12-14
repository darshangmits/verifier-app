"use client";

import Link from "next/link";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";

export default function ForgotPasswordPage() {
	const [sentTo, setSentTo] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const email = String(new FormData(e.currentTarget).get("email")).trim();
		setPending(true);
		setError(null);
		const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
		setPending(false);
		if (error) setError(error.message || "Something went wrong. Please try again.");
		else setSentTo(email);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">Reset your password</CardTitle>
				<CardDescription>
					{sentTo
						? <>If <b className="text-foreground">{sentTo}</b> has an account, a reset link is on its way. It works for one hour.</>
						: "Enter your account's email and we'll send you a link to choose a new password."}
				</CardDescription>
			</CardHeader>
			{!sentTo && (
				<form onSubmit={onSubmit}>
					<CardContent className="grid gap-4">
						<FormError message={error} />
						<Field id="email" label="Email" type="email" autoComplete="email" required autoFocus />
					</CardContent>
					<CardFooter className="mt-6">
						<Button type="submit" className="h-10 w-full" disabled={pending}>
							{pending ? "Sending…" : "Send reset link"}
						</Button>
					</CardFooter>
				</form>
			)}
			<CardContent className={sentTo ? "" : "pt-2"}>
				<Link href="/login" className="text-sm underline-offset-4 hover:underline">
					Back to log in
				</Link>
			</CardContent>
		</Card>
	);
}
