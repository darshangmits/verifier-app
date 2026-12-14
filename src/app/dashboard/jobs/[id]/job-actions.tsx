"use client";

import { ChevronDown, Download, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { RowStatus } from "@/lib/results";
import { cn } from "@/lib/utils";
import { RECHECK_CHOICES, type RecheckChoice } from "./job-helpers";

/** "Re-check ▾": which results to queue again, with how many each would be. */
export function RecheckMenu({ count, onPick }: { count: (c: RecheckChoice) => number; onPick: (c: RecheckChoice) => void }) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={<Button variant="outline" className="h-9" />}>
				<RotateCcw /> Re-check <ChevronDown />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-60">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Check these addresses again</DropdownMenuLabel>
					{RECHECK_CHOICES.map((c) => (
						<DropdownMenuItem key={c.label} disabled={!count(c)} onClick={() => onPick(c)}>
							<span className="flex-1">{c.label}</span><span className="text-muted-foreground tabular-nums">{count(c)}</span>
						</DropdownMenuItem>
					))}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** "Download ▾": a file per result group, as CSV or Excel, with the original columns. */
export function DownloadMenu({ apiBase, counts, total }: { apiBase: string; counts: Partial<Record<RowStatus, number>>; total: number }) {
	const [format, setFormat] = useState<"csv" | "xlsx">("csv");
	const groups = [
		["usable", "Usable (safe + risky)", (counts.safe ?? 0) + (counts.risky ?? 0)],
		["safe", "Safe only", counts.safe ?? 0],
		["invalid", "Invalid only", counts.invalid ?? 0],
		["unknown", "Unknown only", counts.unknown ?? 0],
		["duplicate", "Duplicates only", counts.duplicate ?? 0],
		["failed", "Failed only", counts.failed ?? 0],
		["stopped", "Stopped only", counts.cancelled ?? 0],
	] as const;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger render={<Button className="h-9" />}>
				<Download /> Download <ChevronDown />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-60">
				<DropdownMenuGroup>
					<div className="flex items-center justify-between gap-2 px-1.5 py-1">
						<DropdownMenuLabel className="p-0">With your original columns</DropdownMenuLabel>
						<div className="flex rounded-md border p-0.5 text-xs" role="group" aria-label="File type">
							{(["csv", "xlsx"] as const).map((f) => (
								<button
									key={f}
									type="button"
									aria-pressed={format === f}
									onClick={() => setFormat(f)}
									className={cn("rounded px-1.5 py-0.5 font-semibold", format === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
								>
									{f === "csv" ? "CSV" : "Excel"}
								</button>
							))}
						</div>
					</div>
					{groups.map(([f, label, n]) => (
						<DropdownMenuItem key={f} disabled={!n} render={<a href={`${apiBase}/export?filter=${f}&format=${format}`} download />}>
							<span className="flex-1">{label}</span><span className="text-muted-foreground tabular-nums">{n}</span>
						</DropdownMenuItem>
					))}
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem render={<a href={`${apiBase}/export?filter=all&format=${format}`} download />}>
					<span className="flex-1">Everything</span><span className="text-muted-foreground tabular-nums">{total}</span>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
