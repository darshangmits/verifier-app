"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { InlineError } from "@/components/app/feedback";
import { Field } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { authClient } from "@/lib/auth-client";

/** Lets people delete their own account and everything in it, after confirming who they are. */
export function DeleteAccountCard({ email, hasPassword, blocked }: { email: string; hasPassword: boolean; blocked: string | null }) {
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [confirm, setConfirm] = useState("");
	const [password, setPassword] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const matches = confirm.trim().toLowerCase() === email.toLowerCase();

	function close(next: boolean) {
		if (pending) return;
		setOpen(next);
		if (!next) { setConfirm(""); setPassword(""); setError(null); }
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		if (pending || !matches || (hasPassword && !password)) return;
		setPending(true);
		setError(null);
		try {
			const res = await fetch("/api/account/delete", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ confirm, password: hasPassword ? password : undefined }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok) return setError(typeof body?.error === "string" ? body.error : "Could not delete the account. Please try again.");
			// The sessions are already gone; this clears the cookie in this browser.
			await authClient.signOut().catch(() => {});
			router.replace("/?deleted=1");
			router.refresh();
		} catch {
			setError("Could not reach the server. Check your connection and refresh this page before trying again.");
		} finally {
			setPending(false);
		}
	}

	return (
		<Card className="ring-destructive/30">
			<CardHeader>
				<CardTitle>Delete account</CardTitle>
				<CardDescription>
					Permanently delete your account and everything in it: your lists and results, API keys, webhooks and Google Sheets connection. This can’t be undone.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-3">
				{blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}
				<div>
					<Button variant="destructive" onClick={() => setOpen(true)} disabled={!!blocked}>
						<Trash2 /> Delete my account
					</Button>
				</div>
			</CardContent>

			<Dialog open={open} onOpenChange={close}>
				<DialogContent>
					<form onSubmit={submit} className="grid gap-4">
						<DialogHeader>
							<DialogTitle>Delete your account?</DialogTitle>
							<DialogDescription>
								All your lists, results, API keys and settings are deleted for good. Download anything you need first.
							</DialogDescription>
						</DialogHeader>
						<Field
							id="delete-confirm"
							label={`Type ${email} to confirm`}
							type="email"
							autoComplete="off"
							value={confirm}
							onChange={(e) => setConfirm(e.target.value)}
							disabled={pending}
							autoFocus
						/>
						{hasPassword ? (
							<Field
								id="delete-password"
								label="Your password"
								type="password"
								autoComplete="current-password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								disabled={pending}
							/>
						) : (
							<p className="text-sm text-muted-foreground">You sign in with Google, so you must have signed in within the last hour.</p>
						)}
						{error && <InlineError>{error}</InlineError>}
						<DialogFooter>
							<Button type="button" variant="outline" onClick={() => close(false)} disabled={pending}>Cancel</Button>
							<Button type="submit" variant="destructive" disabled={pending || !matches || (hasPassword && !password)}>
								{pending ? <><Loader2 className="animate-spin" /> Deleting…</> : "Delete account"}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</Card>
	);
}
