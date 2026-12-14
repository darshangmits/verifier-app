"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { LocalTime } from "@/components/local-time";
import { num } from "@/lib/format";

export function AccountForms({ name, email, cap, createdAt, children }: { name: string; email: string; cap: number; createdAt: string; children?: React.ReactNode }) {
	const router = useRouter();
	const [savingName, setSavingName] = useState(false);
	const [savingPw, setSavingPw] = useState(false);

	async function saveName(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		setSavingName(true);
		const { error } = await authClient.updateUser({ name: String(new FormData(e.currentTarget).get("name")).trim() });
		setSavingName(false);
		if (error) return toast.error(error.message || "Could not save.");
		toast.success("Saved.");
		router.refresh();
	}

	async function changePassword(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = e.currentTarget;
		const data = new FormData(form);
		const newPassword = String(data.get("new"));
		if (newPassword !== String(data.get("repeat"))) return toast.error("The new passwords don't match.");
		setSavingPw(true);
		const { error } = await authClient.changePassword({
			currentPassword: String(data.get("current")),
			newPassword,
			revokeOtherSessions: true,
		});
		setSavingPw(false);
		if (error) return toast.error(error.code === "INVALID_PASSWORD" ? "Your current password is wrong." : error.message || "Could not change the password.");
		form.reset();
		toast.success("Password changed. Other devices were logged out.");
	}

	async function signOutEverywhere() {
		await authClient.revokeSessions();
		await authClient.signOut();
		router.push("/login");
	}

	return (
		<div className="grid max-w-2xl gap-4">
			<Card>
				<CardHeader>
					<CardTitle>Profile</CardTitle>
					<CardDescription>
						{email} · member since <LocalTime value={createdAt} mode="date" /> · {num(cap)} free checks per day
					</CardDescription>
				</CardHeader>
				<form onSubmit={saveName}>
					<CardContent>
						<Field id="name" label="Name" defaultValue={name} required autoComplete="name" />
					</CardContent>
					<CardFooter className="mt-4">
						<Button type="submit" disabled={savingName}>{savingName ? "Saving…" : "Save"}</Button>
					</CardFooter>
				</form>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Change password</CardTitle>
					<CardDescription>You’ll stay logged in here; other devices are logged out.</CardDescription>
				</CardHeader>
				<form onSubmit={changePassword}>
					<CardContent className="grid gap-4">
						<Field id="current" label="Current password" type="password" autoComplete="current-password" required />
						<Field id="new" label="New password" type="password" autoComplete="new-password" minLength={8} required />
						<Field id="repeat" label="Repeat new password" type="password" autoComplete="new-password" minLength={8} required />
					</CardContent>
					<CardFooter className="mt-4">
						<Button type="submit" disabled={savingPw}>{savingPw ? "Saving…" : "Change password"}</Button>
					</CardFooter>
				</form>
			</Card>

			{children}

			<Card>
				<CardHeader>
					<CardTitle>Sessions</CardTitle>
					<CardDescription>Log out on every device, including this one.</CardDescription>
				</CardHeader>
				<CardFooter>
					<Button variant="outline" onClick={signOutEverywhere}>Log out everywhere</Button>
				</CardFooter>
			</Card>
		</div>
	);
}
