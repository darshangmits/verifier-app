"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { InlineError } from "@/components/app/feedback";
import { NextStepLabel, StatusBadge } from "@/components/app/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { NextStep, RowStatus } from "@/lib/results";
import { cn } from "@/lib/utils";

type Result = {
	email: string; status: RowStatus; next: NextStep | null; reason: string; suggestion: string | null;
	catchAll: boolean | null; disposable: boolean | null; role: boolean | null; free: boolean | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Try-it-now box on the home page: a few free checks a day, no account needed. */
export function PublicCheck({ perIp }: { perIp: number }) {
	const [email, setEmail] = useState("");
	const [trap, setTrap] = useState("");
	const [phase, setPhase] = useState<"idle" | "waiting" | "done" | "error">("idle");
	const [message, setMessage] = useState("");
	const [result, setResult] = useState<Result | null>(null);

	async function check(e: React.FormEvent) {
		e.preventDefault();
		if (phase === "waiting") return;
		setPhase("waiting");
		setResult(null);
		setMessage("");
		try {
			const res = await fetch("/api/public/check", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email, website: trap }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || !body?.id) throw new Error(body?.error ?? "Something went wrong. Please try again in a moment.");
			const started = Date.now();
			for (;;) {
				await sleep(Date.now() - started < 10_000 ? 1000 : 3000);
				const p = await fetch(`/api/public/check/${body.id}`, { cache: "no-store" }).then((r) => r.json());
				if (!p.pending) {
					setResult(p.result);
					setPhase("done");
					return;
				}
				if (!p.checkerOnline) setMessage("The checker is busy restarting. Your check will run shortly; keep this page open.");
				else if (Date.now() - started > 20_000) setMessage("Some mail servers take longer to answer. Still checking…");
				if (Date.now() - started > 120_000) throw new Error("This mail server is taking too long to answer. Try again later.");
			}
		} catch (err) {
			setMessage((err as Error).message);
			setPhase("error");
		}
	}

	return (
		<div className="mx-auto w-full max-w-xl text-left">
			<form onSubmit={check} className="flex flex-col gap-2 sm:flex-row">
				<Input
					type="email"
					required
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					placeholder="name@company.com"
					className="h-12 min-w-0 flex-1 text-base"
					aria-label="Email address to check"
				/>
				{/* Hidden from people; bots that fill every field give themselves away. */}
				<input type="text" name="website" value={trap} onChange={(e) => setTrap(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
				<Button type="submit" className="h-12 px-6 text-base" disabled={phase === "waiting"}>
					{phase === "waiting" ? <><Loader2 className="animate-spin" /> Checking…</> : "Check for free"}
				</Button>
			</form>
			<p className="mt-2 text-center text-xs text-muted-foreground">
				No sign-up needed for {perIp} checks a day. Nothing is sent to the address.
			</p>
			{phase === "waiting" && <p className="mt-4 text-center text-sm text-muted-foreground" aria-live="polite">{message || "Asking the mail server… usually 2–10 seconds."}</p>}
			{phase === "error" && <InlineError className="mt-4">{message}</InlineError>}
			{phase === "done" && result && (
				<div className="mt-5 rounded-xl border bg-card p-5 shadow-sm" aria-live="polite">
					<div className="flex flex-wrap items-center gap-2">
						<StatusBadge status={result.status} className="px-3 py-1 text-xs" />
						{result.next && <NextStepLabel step={result.next} className="text-sm" />}
					</div>
					<p className="mt-3 text-lg font-semibold break-all">{result.email}</p>
					<p className="mt-1 text-muted-foreground">{result.reason}</p>
					{result.suggestion && <p className="mt-1 text-sm text-risky">Did you mean {result.suggestion}?</p>}
					<div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
						{result.catchAll && <span>Catch-all domain</span>}
						{result.disposable && <span>Temporary address</span>}
						{result.role && <span>Shared role address</span>}
						{result.free !== null && <span>{result.free ? "Free email provider" : "Company domain"}</span>}
					</div>
					<div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
						<p className="min-w-0 flex-1 text-sm">Have a whole list? Check up to 2,000 addresses a day, free.</p>
						<Link href="/signup" className={cn(buttonVariants(), "h-9")}>Sign up free</Link>
					</div>
				</div>
			)}
		</div>
	);
}
