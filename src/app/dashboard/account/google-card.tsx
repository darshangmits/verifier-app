"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { GoogleSheetsClient } from "@/lib/google-oauth";

export function GoogleCard({ google }: { google: GoogleSheetsClient }) {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	if (!google.available) return null;

	async function disconnect() {
		setBusy(true);
		try {
			const res = await fetch("/api/google/disconnect", { method: "POST" });
			if (!res.ok) return toast.error("Could not disconnect. Please try again.");
			toast.success("Google disconnected. Sheets you linked stop updating.");
			router.refresh();
		} catch {
			toast.error("Could not reach the server. Please try again.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>Google Sheets</CardTitle>
				<CardDescription>
					Import lists from Google Drive and write results back into the sheet. The app can only open the sheets you choose.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm">
					{google.connected ? <>Connected{google.email ? <> as <b>{google.email}</b></> : null}</> : <span className="text-muted-foreground">Not connected</span>}
				</p>
				{google.connected ? (
					<Button variant="outline" onClick={() => void disconnect()} disabled={busy}>{busy ? "Disconnecting…" : "Disconnect"}</Button>
				) : (
					<Button render={<a href="/api/google/connect?returnTo=/dashboard/account" />}>Connect Google</Button>
				)}
			</CardContent>
		</Card>
	);
}
