"use client";

import { ClipboardCopy, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CopyButton, copyText } from "@/components/app/copy-button";
import { InlineError } from "@/components/app/feedback";
import { StatusBadge } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { PRECHECK_KINDS } from "@/lib/precheck";
import type { RowStatus, Summary } from "@/lib/results";

export const QUICK_LIMIT = 50;
type Row = Summary & { id: number; idx: number; email: string; status: RowStatus };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Addresses found in pasted text: one per line, or separated by commas, spaces or semicolons. */
function findEmails(text: string) {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of text.split(/[\s,;<>()"]+/)) {
		const e = raw.replace(/^mailto:/i, "").replace(/[.:]+$/, "");
		if (!e.includes("@") || seen.has(e.toLowerCase())) continue;
		seen.add(e.toLowerCase());
		out.push(e);
	}
	return out;
}

/** Check a few pasted addresses at once and see the results here, without uploading a file. */
export function QuickList() {
	const router = useRouter();
	const [text, setText] = useState("");
	const [jobId, setJobId] = useState<string | null>(null);
	const [rows, setRows] = useState<Row[]>([]);
	const [pending, setPending] = useState(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const emails = findEmails(text);
	const tooMany = emails.length > QUICK_LIMIT;

	async function start(e: React.FormEvent) {
		e.preventDefault();
		if (busy || !emails.length || tooMany) return;
		setBusy(true);
		setError("");
		setRows([]);
		try {
			const res = await fetch("/api/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: `Quick check · ${emails.length} ${emails.length === 1 ? "address" : "addresses"}`,
					contacts: emails.map((email) => ({ email })),
					skipKinds: PRECHECK_KINDS.filter((k) => k.skipByDefault).map((k) => k.kind),
				}),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || !body) throw new Error(body?.error || `The server had a problem (${res.status}). Please try again in a moment.`);
			setJobId(body.id);
		} catch (err) {
			setError((err as Error).message);
			setBusy(false);
		}
	}

	// Follow the job until every address has an answer.
	useEffect(() => {
		if (!jobId) return;
		let alive = true;
		(async () => {
			for (let i = 0; alive; i++) {
				try {
					const [p, t] = await Promise.all([
						fetch(`/api/jobs/${jobId}`, { cache: "no-store" }).then((r) => r.json()),
						fetch(`/api/jobs/${jobId}/tasks`, { cache: "no-store" }).then((r) => r.json()),
					]);
					if (!alive) return;
					setRows(t.rows);
					const left = (p.counts.queued ?? 0) + (p.counts.running ?? 0);
					setPending(left);
					if (!left) break;
				} catch {
					// Keep trying; the network may be back on the next round.
				}
				await sleep(i < 10 ? 2000 : 5000);
			}
			if (!alive) return;
			setBusy(false);
			window.dispatchEvent(new Event("usage:changed"));
			router.refresh();
		})();
		return () => { alive = false; };
	}, [jobId, router]);

	const usable = rows.filter((r) => r.status === "safe" || r.status === "risky").map((r) => r.email);

	return (
		<Card>
			<CardContent>
				<form onSubmit={start} className="space-y-3">
					<Textarea
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder={"Paste up to 50 addresses, one per line or separated by commas.\nanna@example.com\nraj@example.org"}
						rows={6}
						className="font-mono text-sm"
						aria-label="Email addresses to check"
					/>
					<div className="flex flex-wrap items-center gap-3">
						<Button type="submit" className="h-10 px-5" disabled={busy || !emails.length || tooMany}>
							{busy ? <><Loader2 className="animate-spin" /> Checking…</> : emails.length ? `Check ${emails.length} ${emails.length === 1 ? "address" : "addresses"}` : "Check addresses"}
						</Button>
						<span className={tooMany ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
							{tooMany
								? <>That&apos;s {emails.length} addresses. Check up to {QUICK_LIMIT} here, or <Link href="/dashboard/bulk" className="underline underline-offset-4">upload a list</Link>.</>
								: emails.length ? `${emails.length} unique ${emails.length === 1 ? "address" : "addresses"} found. Each uses one check.` : "Duplicates are removed automatically."}
						</span>
					</div>
				</form>
				{error && <InlineError className="mt-4">{error}</InlineError>}
				{jobId && (
					<div className="mt-6 border-t pt-4">
						<div className="mb-3 flex flex-wrap items-center gap-2">
							<p className="flex-1 text-sm text-muted-foreground" aria-live="polite">
								{pending ? `${rows.length - pending} of ${rows.length} done. You can leave; results are saved in History.` : `Done. ${usable.length} of ${rows.length} usable.`}
							</p>
							{!pending && usable.length > 0 && (
								<Button variant="outline" size="sm" onClick={() => void copyText(usable.join("\n"), `Copied ${usable.length} usable ${usable.length === 1 ? "address" : "addresses"}.`)}>
									<ClipboardCopy /> Copy usable
								</Button>
							)}
							<Button variant="outline" size="sm" render={<Link href={`/dashboard/jobs/${jobId}`} />}>Open full results</Button>
						</div>
						<ul className="divide-y rounded-md border">
							{rows.map((r) => (
								<li key={r.id} className="flex items-center gap-3 px-3 py-2">
									<StatusBadge status={r.status} />
									<span className="min-w-0 truncate font-medium">{r.email}</span>
									<CopyButton text={r.email} label={`Copy ${r.email}`} />
									<span className="hidden min-w-0 flex-1 truncate text-right text-sm text-muted-foreground md:block" title={r.reason}>{r.reason}</span>
								</li>
							))}
						</ul>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
