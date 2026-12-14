"use client";

import { Link2, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/app/copy-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** "Share" on a results page: turn a read-only link on or off and copy it. */
export function ShareButton({ jobId, name, token, onChange }: { jobId: string; name: string; token: string | null; onChange: () => void }) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	// The server's answer wins until the next progress poll catches up.
	const [current, setCurrent] = useState<string | null | undefined>(undefined);
	const live = current === undefined ? token : current;
	const url = live && typeof window !== "undefined" ? `${window.location.origin}/share/${live}` : "";

	async function toggle(on: boolean) {
		if (busy) return;
		setBusy(true);
		try {
			const r = await fetch(`/api/jobs/${jobId}/${on ? "share" : "unshare"}`, { method: "POST" });
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(body?.error ?? "Couldn't change sharing. Please try again.");
			setCurrent(body.token ?? null);
			onChange();
			toast.success(on ? "Link created. Anyone with it can view these results." : "Sharing stopped. The link no longer works.");
		} catch {
			toast.error("Couldn't reach the server. Check your connection.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<Button variant="outline" className="h-9" onClick={() => setOpen(true)}>
				{live ? <Link2 /> : <Share2 />} {live ? "Shared" : "Share"}
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Share “{name}”</DialogTitle>
						<DialogDescription>
							Anyone with the link can see these results and download them, including your extra columns (names, companies…), without logging in.
							They can&apos;t re-check, stop or delete anything, and they don&apos;t see your account.
						</DialogDescription>
					</DialogHeader>
					{live ? (
						<div className="my-2 grid gap-2">
							<div className="flex items-center gap-2">
								<Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="h-9 font-mono text-xs" aria-label="Share link" />
								<CopyButton text={url} label="Copy link" />
							</div>
							<p className="text-xs text-muted-foreground">Stop sharing at any time; the link stops working at once. Deleting the list also ends it.</p>
						</div>
					) : (
						<p className="my-2 text-sm text-muted-foreground">Nothing is shared yet.</p>
					)}
					<DialogFooter>
						{live ? (
							<>
								<Button variant="outline" className="text-destructive" disabled={busy} onClick={() => void toggle(false)}>Stop sharing</Button>
								<Button onClick={() => setOpen(false)}>Done</Button>
							</>
						) : (
							<>
								<Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
								<Button disabled={busy} onClick={() => void toggle(true)}><Link2 /> Create link</Button>
							</>
						)}
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
