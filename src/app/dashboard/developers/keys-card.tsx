"use client";

import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { CopyButton } from "@/components/app/copy-button";
import { EmptyState } from "@/components/app/feedback";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Key = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };

/** Create, list and revoke API keys. A new key is shown once, in a dialog. */
export function KeysCard({ initial }: { initial: Key[] }) {
	const [keys, setKeys] = useState(initial);
	const [creating, setCreating] = useState(false);
	const [name, setName] = useState("");
	const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
	const [revoking, setRevoking] = useState<Key | null>(null);
	const [busy, setBusy] = useState(false);

	async function create() {
		if (busy) return;
		setBusy(true);
		try {
			const r = await fetch("/api/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(body?.error ?? "Couldn't create the key. Please try again.");
			setKeys((k) => [{ id: body.id, name: body.name, prefix: body.prefix, createdAt: body.createdAt, lastUsedAt: null }, ...k]);
			setCreated({ name: body.name, key: body.key });
			setCreating(false);
			setName("");
		} catch {
			toast.error("Couldn't reach the server. Check your connection.");
		} finally {
			setBusy(false);
		}
	}

	async function revoke() {
		if (!revoking || busy) return;
		setBusy(true);
		try {
			const r = await fetch(`/api/keys/${revoking.id}`, { method: "DELETE" });
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(body?.error ?? "Couldn't revoke the key. Please try again.");
			setKeys((k) => k.filter((x) => x.id !== revoking.id));
			toast.success("Key revoked. Apps using it stop working now.");
			setRevoking(null);
		} catch {
			toast.error("Couldn't reach the server. Check your connection.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>API keys</CardTitle>
				<CardDescription>A key acts as you: its checks use your daily free checks and its lists appear in your History.</CardDescription>
				<CardAction>
					<Button className="h-9" onClick={() => setCreating(true)}><Plus /> New key</Button>
				</CardAction>
			</CardHeader>
			<CardContent className="px-0">
				{keys.length ? (
					<ul className="divide-y border-y">
						{keys.map((k) => (
							<li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
								<KeyRound className="size-4 text-muted-foreground" />
								<div className="min-w-0 flex-1">
									<p className="truncate font-medium">{k.name}</p>
									<p className="font-mono text-xs text-muted-foreground">{k.prefix}…</p>
								</div>
								<p className="text-xs text-muted-foreground">
									Created <LocalTime value={k.createdAt} mode="date" /> · {k.lastUsedAt ? <>last used <LocalTime value={k.lastUsedAt} /></> : "never used"}
								</p>
								<Button variant="ghost" size="sm" className="text-destructive" onClick={() => setRevoking(k)}><Trash2 /> Revoke</Button>
							</li>
						))}
					</ul>
				) : (
					<EmptyState bare icon={KeyRound} title="No keys yet" className="py-6">Create one to use the API from your own code.</EmptyState>
				)}
			</CardContent>

			<Dialog open={creating} onOpenChange={setCreating}>
				<DialogContent>
					<form onSubmit={(e) => { e.preventDefault(); void create(); }}>
						<DialogHeader>
							<DialogTitle>New API key</DialogTitle>
							<DialogDescription>Name it after the app or script that will use it, so you know which one to revoke later.</DialogDescription>
						</DialogHeader>
						<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. CRM sync" autoFocus className="my-4" aria-label="Key name" />
						<DialogFooter>
							<Button type="button" variant="outline" onClick={() => setCreating(false)} disabled={busy}>Cancel</Button>
							<Button type="submit" disabled={busy || !name.trim()}>Create key</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>

			<Dialog open={!!created} onOpenChange={(o) => !o && setCreated(null)}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Copy your key now</DialogTitle>
						<DialogDescription>
							This is the only time “{created?.name}” is shown. Store it somewhere safe, like your app&apos;s secret settings. If you lose it, revoke it and create a new one.
						</DialogDescription>
					</DialogHeader>
					<div className="my-2 flex items-center gap-2 rounded-md border bg-muted/50 p-2">
						<code className="min-w-0 flex-1 font-mono text-sm break-all">{created?.key}</code>
						{created && <CopyButton text={created.key} label="Copy key" />}
					</div>
					<DialogFooter>
						<Button onClick={() => setCreated(null)}>I&apos;ve saved it</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<ConfirmDialog
				open={!!revoking}
				onOpenChange={(o) => !o && setRevoking(null)}
				title={`Revoke “${revoking?.name}”?`}
				description="Anything using this key stops working at once. Lists it already started keep running and stay in your History."
				confirmLabel="Revoke key"
				cancelLabel="Cancel"
				destructive
				pending={busy}
				onConfirm={() => void revoke()}
			/>
		</Card>
	);
}
