"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

export function ResendButton({ email: initial }: { email: string }) {
	const [email, setEmail] = useState(initial);
	const [pending, setPending] = useState(false);

	async function resend() {
		if (!email) return;
		setPending(true);
		const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/dashboard" });
		setPending(false);
		if (error) toast.error(error.message || "Could not send the email.");
		else toast.success("Sent. Check your inbox.");
	}

	return (
		<div className="grid gap-3">
			{!initial && (
				<Input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="h-10" />
			)}
			<Button variant="outline" className="h-10" onClick={resend} disabled={pending || !email}>
				{pending ? "Sending…" : "Send the link again"}
			</Button>
			<Link href="/login" className="text-center text-sm underline-offset-4 hover:underline">
				Back to log in
			</Link>
		</div>
	);
}
