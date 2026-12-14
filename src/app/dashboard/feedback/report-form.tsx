"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** Splits pasted text (one per line, a column from a sheet, or a bounce report) into addresses. */
const addressesIn = (text: string) => text.match(/[^\s,;<>"'()]+@[^\s,;<>"'()]+/g) ?? [];

export function ReportForm() {
	const router = useRouter();
	const [text, setText] = useState("");
	const [busy, setBusy] = useState<null | "bounced" | "delivered">(null);
	const emails = addressesIn(text);

	async function report(outcome: "bounced" | "delivered") {
		if (busy || !emails.length) return;
		setBusy(outcome);
		try {
			const r = await fetch("/api/feedback", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ emails: emails.slice(0, 5000), outcome }),
			});
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(typeof body?.error === "string" ? body.error : "Could not save the report. Please try again.");
			const unmatched = body.saved - body.matched;
			toast.success(
				`Saved ${body.saved.toLocaleString("en-US")} ${outcome === "bounced" ? "bounces" : "deliveries"}.` +
				(unmatched ? ` ${unmatched.toLocaleString("en-US")} ${unmatched === 1 ? "wasn't" : "weren't"} checked on your account, so ${unmatched === 1 ? "it isn't" : "they aren't"} compared.` : ""),
			);
			setText("");
			router.refresh();
		} catch {
			toast.error("Could not save the report. Check your connection and try again.");
		} finally {
			setBusy(null);
		}
	}

	return (
		<Card>
			<CardContent className="grid gap-3">
				<textarea
					value={text}
					onChange={(e) => setText(e.target.value)}
					rows={8}
					placeholder={"Paste addresses, one per line, or a bounce report\nname@example.com\nother@example.org"}
					aria-label="Addresses to report"
					className="min-h-40 w-full rounded-md border bg-transparent px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
				/>
				<div className="flex flex-wrap items-center gap-2">
					<span className="mr-auto text-sm text-muted-foreground tabular-nums">
						{emails.length ? `${emails.length.toLocaleString("en-US")} ${emails.length === 1 ? "address" : "addresses"} found` : "Up to 5,000 at a time. Reporting an address again replaces its earlier report."}
					</span>
					<Button variant="outline" disabled={!emails.length || !!busy} onClick={() => void report("delivered")}>
						{busy === "delivered" && <Loader2 className="animate-spin" />} These were delivered
					</Button>
					<Button disabled={!emails.length || !!busy} onClick={() => void report("bounced")}>
						{busy === "bounced" && <Loader2 className="animate-spin" />} These bounced
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
