"use client";

import { Ban, CheckCircle2, CircleHelp, Clock, Copy, Loader2, type LucideIcon, MinusCircle, OctagonAlert, TriangleAlert, XCircle } from "lucide-react";
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { NEXT_STEP_EXPLAIN, type NextStep, type RowStatus } from "@/lib/results";
import { cn } from "@/lib/utils";

const LABEL: Record<RowStatus, string> = {
	safe: "Safe",
	risky: "Risky",
	invalid: "Invalid",
	unknown: "Unknown",
	queued: "Pending",
	running: "In Progress",
	skipped: "Skipped",
	duplicate: "Duplicate",
	failed: "Failed",
	cancelled: "Stopped",
};

const TONE: Record<string, string> = {
	safe: "text-safe bg-safe-subtle",
	risky: "text-risky bg-risky-subtle",
	invalid: "text-invalid bg-invalid-subtle",
	unknown: "text-unknown bg-unknown-subtle",
};

/** A shape per status, so the result doesn't depend on colour alone. */
const ICON: Record<RowStatus, LucideIcon> = {
	safe: CheckCircle2,
	risky: TriangleAlert,
	invalid: XCircle,
	unknown: CircleHelp,
	queued: Clock,
	running: Loader2,
	skipped: MinusCircle,
	duplicate: Copy,
	failed: OctagonAlert,
	cancelled: Ban,
};

const STEP_TONE: Record<NextStep, string> = {
	"Send": "text-safe",
	"Send with care": "text-risky",
	"Fix typo": "text-risky",
	"Remove": "text-invalid",
	"Re-check later": "text-unknown",
};

/** What to do with an address; the explanation shows on hover and keyboard focus. */
export function NextStepLabel({ step, className }: { step: NextStep | null; className?: string }) {
	if (!step) return <span className="text-muted-foreground">—</span>;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<span
						tabIndex={0}
						className={cn(
							"cursor-help rounded-sm font-semibold underline decoration-dotted decoration-1 underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
							STEP_TONE[step],
							className,
						)}
					>
						{step}
					</span>
				}
			/>
			<TooltipContent>{NEXT_STEP_EXPLAIN[step]}</TooltipContent>
		</Tooltip>
	);
}

export function statusLabel(s: RowStatus) {
	return LABEL[s] ?? s;
}

export function StatusBadge({ status, className }: { status: RowStatus; className?: string }) {
	const Icon = ICON[status];
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
				TONE[status] ?? "border border-dashed text-muted-foreground",
				className,
			)}
		>
			{Icon && <Icon className={cn("size-3.5 shrink-0", status === "running" && "animate-spin")} aria-hidden />}
			{statusLabel(status)}
		</span>
	);
}

/** Order matters: neighbours in the bar were validated to stay distinguishable. */
const SEGMENTS: { key: RowStatus; fill?: string }[] = [
	{ key: "safe", fill: "var(--chart-safe)" },
	{ key: "risky", fill: "var(--chart-risky)" },
	{ key: "unknown", fill: "var(--chart-unknown)" },
	{ key: "invalid", fill: "var(--chart-invalid)" },
	{ key: "failed", fill: "var(--chart-invalid)" },
	{ key: "running" },
	{ key: "queued" },
	{ key: "skipped" },
	{ key: "duplicate" },
	{ key: "cancelled" },
];

/** Part-to-whole bar with a labelled legend; every segment has a hover tooltip. */
export function SummaryBar({ counts, className }: { counts: Partial<Record<RowStatus, number>>; className?: string }) {
	const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
	const parts = SEGMENTS.filter((s) => (counts[s.key] ?? 0) > 0);
	const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
	const pct = (n: number) => (total ? Math.round((100 * n) / total) : 0);
	if (!total) return null;
	return (
		<div className={className}>
			<div
				role="img"
				aria-label={parts.map((p) => `${statusLabel(p.key)} ${counts[p.key]}`).join(", ")}
				className="flex h-4 gap-0.5"
				onMouseLeave={() => setTip(null)}
			>
				{parts.map((p) => (
					<div
						key={p.key}
						className={cn(
							"h-full min-w-[3px] first:rounded-l-[4px] last:rounded-r-[4px]",
							!p.fill && "border border-dashed border-border bg-[repeating-linear-gradient(45deg,var(--border)_0_3px,transparent_3px_7px)]",
						)}
						style={{ flex: `${counts[p.key]} 1 0`, background: p.fill }}
						onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, text: `${statusLabel(p.key)}: ${counts[p.key]!.toLocaleString("en-US")} (${pct(counts[p.key]!)}%)` })}
					/>
				))}
			</div>
			<div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
				{parts.map((p) => (
					<span key={p.key} className="inline-flex items-center gap-1.5">
						<i
							className={cn("inline-block size-2.5 rounded-[3px]", !p.fill && "border border-dashed border-muted-foreground")}
							style={{ background: p.fill }}
						/>
						{statusLabel(p.key)} <b className="font-semibold text-foreground">{counts[p.key]!.toLocaleString("en-US")}</b> {pct(counts[p.key]!)}%
					</span>
				))}
			</div>
			{tip && (
				<div
					role="tooltip"
					className="pointer-events-none fixed z-50 rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background shadow"
					style={{ left: tip.x + 12, top: tip.y - 34 }}
				>
					{tip.text}
				</div>
			)}
		</div>
	);
}
