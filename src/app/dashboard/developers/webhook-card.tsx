"use client";

import { Eye, EyeOff, RefreshCw, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { CopyButton } from "@/components/app/copy-button";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Hook = { url: string; secret: string | null; lastAttemptAt: string | null; lastStatus: number | null; lastError: string | null };

/** The account's webhook: URL, signing secret, a test button and the last delivery. */
export function WebhookCard({ initial }: { initial: Hook | null }) {
	const [hook, setHook] = useState(initial);
	const [url, setUrl] = useState(initial?.url ?? "");
	const [show, setShow] = useState(false);
	const [busy, setBusy] = useState(false);
	const [confirm, setConfirm] = useState<null | "rotate" | "delete">(null);

	async function call(method: string, path: string, body?: unknown) {
		setBusy(true);
		try {
			const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
			const data = await r.json().catch(() => null);
			if (!r.ok) {
				toast.error(data?.error ?? "Something went wrong. Please try again.");
				return null;
			}
			return data;
		} catch {
			toast.error("Couldn't reach the server. Check your connection.");
			return null;
		} finally {
			setBusy(false);
		}
	}

	async function save(rotateSecret = false) {
		const data = await call("PUT", "/api/webhook", { url, rotateSecret });
		if (!data) return;
		setHook(data.webhook);
		setConfirm(null);
		toast.success(rotateSecret ? "New signing secret created. Update it in your app." : "Webhook saved.");
	}

	async function remove() {
		if (!(await call("DELETE", "/api/webhook"))) return;
		setHook(null);
		setUrl("");
		setConfirm(null);
		toast.success("Webhook removed.");
	}

	async function test() {
		const result = await call("POST", "/api/webhook/test");
		if (!result) return;
		setHook((h) => h && { ...h, lastAttemptAt: new Date().toISOString(), lastStatus: result.status, lastError: result.error });
		if (result.ok) toast.success(`Delivered: your endpoint answered ${result.status}.`);
		else toast.error(`Not delivered: ${result.error}`);
	}

	const changed = url.trim() !== (hook?.url ?? "");

	return (
		<Card>
			<CardHeader>
				<CardTitle>Webhook</CardTitle>
				<CardDescription>
					When a list finishes (from the website or the API), we POST a <code className="font-mono text-xs">job.finished</code> event to this URL, usually within a minute.
					Failed deliveries are retried for about eight hours.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4">
				<form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
					<Input
						type="url"
						value={url}
						onChange={(e) => setUrl(e.target.value)}
						placeholder="https://your-app.example.com/webhooks/email-verifier"
						className="h-9 min-w-0 flex-1 basis-72"
						aria-label="Webhook URL"
					/>
					<Button type="submit" className="h-9" disabled={busy || !url.trim() || !changed}>{hook ? "Save URL" : "Add webhook"}</Button>
				</form>
				{hook && (
					<>
						<div className="grid gap-1.5">
							<p className="text-sm font-medium">Signing secret</p>
							<div className="flex flex-wrap items-center gap-2">
								{hook.secret ? (
									<>
										<code className="min-w-0 flex-1 rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-sm break-all">
											{show ? hook.secret : `${hook.secret.slice(0, 10)}${"•".repeat(20)}`}
										</code>
										<Button variant="ghost" size="icon-sm" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide secret" : "Show secret"}>
											{show ? <EyeOff /> : <Eye />}
										</Button>
										<CopyButton text={hook.secret} label="Copy secret" />
									</>
								) : (
									<p className="flex-1 text-sm text-destructive">The secret can&apos;t be read after a server change. Create a new one.</p>
								)}
								<Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm("rotate")}><RefreshCw /> New secret</Button>
							</div>
							<p className="text-xs text-muted-foreground">Use it to check each call really came from us; see “Checking webhook signatures” below.</p>
						</div>
						<div className="flex flex-wrap items-center gap-3 border-t pt-4">
							<p className="min-w-0 flex-1 text-sm text-muted-foreground">
								{hook.lastAttemptAt ? (
									<>
										Last delivery <LocalTime value={hook.lastAttemptAt} />:{" "}
										{hook.lastStatus && hook.lastStatus >= 200 && hook.lastStatus < 300
											? <span className="text-safe">delivered ({hook.lastStatus})</span>
											: <span className="text-destructive">failed{hook.lastError ? ` – ${hook.lastError}` : ""}</span>}
									</>
								) : "Nothing sent yet."}
							</p>
							<Button variant="outline" size="sm" disabled={busy || changed} onClick={() => void test()}><Send /> Send test event</Button>
							<Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => setConfirm("delete")}><Trash2 /> Remove</Button>
						</div>
					</>
				)}
			</CardContent>
			<ConfirmDialog
				open={confirm === "rotate"}
				onOpenChange={(o) => !o && setConfirm(null)}
				title="Create a new signing secret?"
				description="The old secret stops working at once. Calls signed with the new one will fail your app's check until you update it there."
				confirmLabel="Create new secret"
				cancelLabel="Cancel"
				pending={busy}
				onConfirm={() => void save(true)}
			/>
			<ConfirmDialog
				open={confirm === "delete"}
				onOpenChange={(o) => !o && setConfirm(null)}
				title="Remove the webhook?"
				description="We'll stop telling your app when lists finish. You can add it again any time; it gets a new secret."
				confirmLabel="Remove webhook"
				cancelLabel="Cancel"
				destructive
				pending={busy}
				onConfirm={() => void remove()}
			/>
		</Card>
	);
}
