"use client";

import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { JobStatusText } from "@/components/app/job-status";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { job } from "@/db/app-schema";

type Job = typeof job.$inferSelect;
const ACTIVE = ["queued", "running", "paused"];

const kindLabel = (k: string) => (k === "single" ? "Single" : k === "bulk" ? "List" : k === "sheets" ? "Google Sheet" : k === "api" ? "API" : k);

/** The History table: open, rename and delete jobs, one at a time or several at once. */
export function JobsTable({ jobs, counts }: { jobs: Job[]; counts: Record<string, Record<string, number>> }) {
	const router = useRouter();
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [renaming, setRenaming] = useState<Job | null>(null);
	const [newName, setNewName] = useState("");
	const [deleting, setDeleting] = useState<string[] | null>(null);
	const [busy, setBusy] = useState(false);

	// A job counts as active while its tasks are waiting, even after "done" is set by a re-check.
	const isActive = (j: Job) => ACTIVE.includes(j.status) || !!((counts[j.id]?.queued ?? 0) + (counts[j.id]?.running ?? 0));
	const deletable = jobs.filter((j) => !isActive(j));
	const allChecked = deletable.length > 0 && deletable.every((j) => selected.has(j.id));
	const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

	async function rename() {
		if (!renaming || busy) return;
		setBusy(true);
		try {
			const r = await fetch(`/api/jobs/${renaming.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: newName }) });
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(body?.error ?? "Could not rename. Please try again.");
			toast.success("Renamed.");
			setRenaming(null);
			router.refresh();
		} catch {
			toast.error("Could not rename. Check your connection and try again.");
		} finally {
			setBusy(false);
		}
	}

	async function remove() {
		if (!deleting || busy) return;
		setBusy(true);
		try {
			const r = await fetch("/api/jobs", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: deleting }) });
			const body = await r.json().catch(() => null);
			if (!r.ok) return toast.error(body?.error ?? "Could not delete. Please try again.");
			toast.success(body.deleted === 1 ? "Deleted." : `${body.deleted} items deleted.`);
			setSelected((s) => { const n = new Set(s); for (const id of deleting) n.delete(id); return n; });
			setDeleting(null);
			router.refresh();
		} catch {
			toast.error("Could not delete. Check your connection and refresh the page.");
		} finally {
			setBusy(false);
		}
	}

	const deletingName = deleting?.length === 1 ? jobs.find((j) => j.id === deleting[0])?.name : null;

	return (
		<>
			{selected.size > 0 && (
				<div className="flex flex-wrap items-center gap-3 border-b bg-muted/50 px-4 py-2 text-sm">
					<span className="font-medium tabular-nums">{selected.size} selected</span>
					<Button variant="destructive" size="sm" onClick={() => setDeleting([...selected])}><Trash2 /> Delete</Button>
					<Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
				</div>
			)}
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead className="w-10 pl-4">
							<Checkbox
								checked={allChecked}
								disabled={!deletable.length}
								onCheckedChange={(on) => setSelected(on ? new Set(deletable.map((j) => j.id)) : new Set())}
								aria-label="Select all finished items on this page"
							/>
						</TableHead>
						<TableHead>Name</TableHead>
						<TableHead className="hidden sm:table-cell">Type</TableHead>
						<TableHead className="hidden text-right md:table-cell">Addresses</TableHead>
						<TableHead className="hidden text-right sm:table-cell">Outcome</TableHead>
						<TableHead className="hidden text-right lg:table-cell">Started</TableHead>
						<TableHead className="w-12 pr-4"><span className="sr-only">Actions</span></TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{jobs.map((j) => {
						const active = isActive(j);
						return (
							<TableRow key={j.id} className="relative" data-state={selected.has(j.id) ? "selected" : undefined}>
								<TableCell className="relative z-10 pl-4">
									<Checkbox
										checked={selected.has(j.id)}
										disabled={active}
										onCheckedChange={(on) => toggle(j.id, on)}
										aria-label={active ? `${j.name} is still being checked` : `Select ${j.name}`}
										title={active ? "Stop it first to delete it." : undefined}
									/>
								</TableCell>
								<TableCell className="max-w-[calc(100vw-7.5rem)] font-medium sm:max-w-72">
									<Link href={`/dashboard/jobs/${j.id}`} className="block truncate after:absolute after:inset-0">{j.name}</Link>
									{/* Narrow screens: the hidden columns, under the name. */}
									<span className="block truncate text-xs font-normal text-muted-foreground lg:hidden">
										<span className="sm:hidden">{kindLabel(j.kind)} · </span>
										<span className="md:hidden">{j.total.toLocaleString("en-US")} {j.total === 1 ? "address" : "addresses"} · </span>
										<LocalTime value={j.createdAt} />
									</span>
									<div className="mt-1 sm:hidden [&>span]:justify-start"><JobStatusText job={j} counts={counts[j.id] ?? {}} /></div>
								</TableCell>
								<TableCell className="hidden text-muted-foreground sm:table-cell">{kindLabel(j.kind)}</TableCell>
								<TableCell className="hidden text-right tabular-nums md:table-cell">{j.total.toLocaleString("en-US")}</TableCell>
								<TableCell className="hidden text-right sm:table-cell"><div className="flex justify-end"><JobStatusText job={j} counts={counts[j.id] ?? {}} /></div></TableCell>
								<TableCell className="hidden text-right text-xs whitespace-nowrap text-muted-foreground lg:table-cell"><LocalTime value={j.createdAt} /></TableCell>
								<TableCell className="relative z-10 pr-4 text-right">
									<DropdownMenu>
										<DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${j.name}`} />}>
											<MoreHorizontal />
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end" className="w-44">
											<DropdownMenuItem onClick={() => { setNewName(j.name); setRenaming(j); }}><Pencil /> Rename</DropdownMenuItem>
											<DropdownMenuItem variant="destructive" disabled={active} onClick={() => setDeleting([j.id])}>
												<Trash2 /> {active ? "Stop it to delete" : "Delete"}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</TableCell>
							</TableRow>
						);
					})}
				</TableBody>
			</Table>

			<Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
				<DialogContent>
					<form onSubmit={(e) => { e.preventDefault(); void rename(); }}>
						<DialogHeader>
							<DialogTitle>Rename</DialogTitle>
						</DialogHeader>
						<Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={200} autoFocus className="my-4" aria-label="New name" />
						<DialogFooter>
							<Button type="button" variant="outline" onClick={() => setRenaming(null)} disabled={busy}>Cancel</Button>
							<Button type="submit" disabled={busy || !newName.trim()}>Save</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<ConfirmDialog
				open={!!deleting}
				onOpenChange={(o) => !o && setDeleting(null)}
				title={deletingName ? `Delete “${deletingName}”?` : `Delete ${deleting?.length ?? 0} items?`}
				description="Their results are removed for good and no longer count in your totals. Download anything you need first. Checks already used today are not given back."
				confirmLabel="Delete"
				cancelLabel="Cancel"
				destructive
				pending={busy}
				onConfirm={() => void remove()}
			/>
		</>
	);
}
