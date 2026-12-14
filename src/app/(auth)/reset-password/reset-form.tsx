"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";

export function ResetForm({ token }: { token: string }) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = new FormData(e.currentTarget);
		const newPassword = String(form.get("password"));
		if (newPassword !== String(form.get("confirm"))) {
			setError("The two passwords don't match.");
			return;
		}
		setPending(true);
		setError(null);
		const { error } = await authClient.resetPassword({ newPassword, token });
		if (error) {
			setPending(false);
			setError(error.code === "INVALID_TOKEN" ? "This reset link has expired. Ask for a new one." : error.message || "Could not change the password.");
			return;
		}
		router.push("/login?reset=1");
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">Choose a new password</CardTitle>
				<CardDescription>You’ll be logged out everywhere else.</CardDescription>
			</CardHeader>
			<form onSubmit={onSubmit}>
				<CardContent className="grid gap-4">
					<FormError message={error} />
					<Field id="password" label="New password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
					<Field id="confirm" label="Repeat new password" type="password" autoComplete="new-password" minLength={8} required />
				</CardContent>
				<CardFooter className="mt-6">
					<Button type="submit" className="h-10 w-full" disabled={pending}>
						{pending ? "Saving…" : "Save new password"}
					</Button>
				</CardFooter>
			</form>
		</Card>
	);
}
