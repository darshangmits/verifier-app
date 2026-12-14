"use client";

import { Check, Loader2, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NextStepLabel, StatusBadge } from "@/components/app/status";
import { InlineError } from "@/components/app/feedback";
import { ResultDetails } from "@/components/app/result-details";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NEXT_STEP_EXPLAIN, RETRY_LATER_REASONS, type RowStatus, type Summary } from "@/lib/results";
import { cn } from "@/lib/utils";

type Row = Summary & { id: number; email: string; status: RowStatus };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Stage = "sending" | "queued" | "running";
const STAGES: { key: Stage; label: string }[] = [
	{ key: "sending", label: "Sent" },
	{ key: "queued", label: "In the queue" },
	{ key: "running", label: "Asking the mail server" },
];

/** Where the check really is: the task's own status, not a timer. */
function Progress({ stage }: { stage: Stage }) {
	const at = STAGES.findIndex((s) => s.key === stage);
	return (
		<ol className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-label="Check progress">
			{STAGES.map((s, i) => (
				<li key={s.key} className={cn("flex items-center gap-1.5", i > at ? "text-muted-foreground" : "text-foreground")} aria-current={i === at ? "step" : undefined}>
					{i < at ? <Check className="size-4 text-safe" /> : i === at ? <Loader2 className="size-4 animate-spin text-primary" /> : <span className="size-4 rounded-full border" />}
					{s.label}
					{i < STAGES.length - 1 && <span className="ml-1 h-px w-5 bg-border" aria-hidden />}
				</li>
			))}
		</ol>
	);
}

export function SingleCheck() {
	const router = useRouter();
	const [email, setEmail] = useState("");
	const [phase, setPhase] = useState<"idle" | "waiting" | "done" | "error">("idle");
	const [message, setMessage] = useState("");
	const [row, setRow] = useState<Row | null>(null);
	const [stage, setStage] = useState<Stage>("sending");

	function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		void check(email);
	}

	async function check(address: string) {
		setPhase("waiting");
		setStage("sending");
		setRow(null);
		setMessage("");
		try {
			const res = await fetch("/api/verify", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: address }),
			});
			// An error page (crash, proxy timeout) isn't JSON; don't show the parser's message.
			const body = await res.json().catch(() => null);
			if (!res.ok || !body) throw new Error(body?.error || `The server had a problem (${res.status}). Please try again in a moment.`);
			const started = Date.now();
			// Poll until the dispatcher has an answer (usually a few seconds).
			for (;;) {
				await sleep(Date.now() - started < 10_000 ? 1000 : 3000);
				const p = await fetch(`/api/jobs/${body.id}`).then((r) => r.json());
				const pending = (p.counts.queued ?? 0) + (p.counts.running ?? 0);
				setStage(p.counts.running ? "running" : "queued");
				if (!pending) break;
				if (Date.now() - started > 20_000) {
					if (!p.checker.online) setMessage("The verification server is offline right now. Your check is saved and will run when it's back; you'll find it under Recent checks.");
					else if (p.usage.used >= p.usage.cap) setMessage("You've used today's free checks. This one will run when the limit resets.");
					else setMessage("Busy right now; your check is in the queue. You can leave this page and find the result under Recent checks.");
				}
				if (Date.now() - started > 180_000) return setPhase("error");
			}
			const t = await fetch(`/api/jobs/${body.id}/tasks`).then((r) => r.json());
			setRow(t.rows[0]);
			setPhase("done");
			window.dispatchEvent(new Event("usage:changed"));
			router.refresh();
		} catch (err) {
			setMessage((err as Error).message);
			setPhase("error");
		}
	}

	return (
		<Card>
			<CardContent>
				<form onSubmit={onSubmit} className="flex flex-wrap gap-2">
					<Input
						type="email"
						required
						autoFocus
						placeholder="name@example.com"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						className="h-11 min-w-0 flex-1 basis-64 text-base"
						aria-label="Email address to check"
					/>
					<Button type="submit" className="h-11 px-6 text-base" disabled={phase === "waiting"}>
						{phase === "waiting" ? <><Loader2 className="animate-spin" /> Checking…</> : "Check"}
					</Button>
				</form>
				<div aria-live="polite">
				{phase === "waiting" && (
					<>
						<Progress stage={stage} />
						<p className="mt-2 text-sm text-muted-foreground">{message || "Most checks take 2–10 seconds."}</p>
					</>
				)}
				{phase === "error" && <InlineError className="mt-4">{message || "The check is taking too long. It stays queued; look under Recent checks later."}</InlineError>}
				{phase === "done" && row && (
					<div className="mt-6 border-t pt-5">
						<StatusBadge status={row.status} className="px-3 py-1 text-xs" />
						<p className="mt-3 break-all text-lg font-semibold">{row.email}</p>
						<p className="mt-1 text-muted-foreground">{row.reason}</p>
						{row.next && (
							<p className="mt-3 text-sm">
								<span className="text-muted-foreground">Next step: </span><NextStepLabel step={row.next} />
								<span className="text-muted-foreground"> · {NEXT_STEP_EXPLAIN[row.next]}</span>
							</p>
						)}
						{row.suggestion && <p className="mt-1 text-sm text-risky">Did you mean {row.suggestion}?</p>}
						{row.status === "unknown" && (
							<div className="mt-4 flex flex-wrap items-center gap-3">
								<Button type="button" variant="outline" onClick={() => void check(row.email)}>
									<RotateCcw /> Check again
								</Button>
								<span className="text-sm text-muted-foreground">
									{RETRY_LATER_REASONS.includes(row.reason)
										? "Usually temporary. If it happens again, wait an hour or more before retrying."
										: "Uses one more check from today's allowance."}
								</span>
							</div>
						)}
						<ResultDetails row={row} className="mt-5" />
					</div>
				)}
				</div>
			</CardContent>
		</Card>
	);
}
