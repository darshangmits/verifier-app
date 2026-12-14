"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type UsageInfo = {
	used: number;
	cap: number;
	waiting: number;
	resetsAt: string | null;
	checker: { online: boolean; pausedUntil: string | null; mailBlocked?: { since: string; reason: string } | null };
};

export function useUsage(intervalMs = 30_000) {
	const [usage, setUsage] = useState<UsageInfo | null>(null);
	useEffect(() => {
		let alive = true;
		const load = () =>
			fetch("/api/usage")
				.then((r) => (r.ok ? r.json() : null))
				.then((u) => alive && u && setUsage(u))
				.catch(() => {});
		load();
		const t = setInterval(load, intervalMs);
		const onFocus = () => load();
		window.addEventListener("focus", onFocus);
		window.addEventListener("usage:changed", onFocus);
		return () => {
			alive = false;
			clearInterval(t);
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("usage:changed", onFocus);
		};
	}, [intervalMs]);
	return usage;
}

/** "5h 12m", or "12m" in the last hour. */
function untilText(ms: number) {
	const minutes = Math.max(1, Math.ceil(ms / 60_000));
	const h = Math.floor(minutes / 60);
	return h ? `${h}h ${minutes % 60}m` : `${minutes}m`;
}

const subscribeMinutes = (tick: () => void) => {
	const t = setInterval(tick, 15_000);
	return () => clearInterval(t);
};
/** The current time to the minute (null while rendering on the server). */
function useMinuteClock() {
	return useSyncExternalStore(subscribeMinutes, () => Math.floor(Date.now() / 60_000) * 60_000, () => null);
}

export function UsagePill() {
	const usage = useUsage();
	const now = useMinuteClock();
	const resetsAt = usage?.resetsAt ? new Date(usage.resetsAt).getTime() : null;
	const left = resetsAt && now ? resetsAt - now : null;
	// Past the reset: fetch the new day's numbers.
	useEffect(() => {
		if (left !== null && left <= 0) window.dispatchEvent(new Event("usage:changed"));
	}, [left]);
	if (!usage) return null;
	const pct = Math.min(100, (100 * usage.used) / Math.max(1, usage.cap));
	const blocked = usage.checker.online && !!usage.checker.mailBlocked;
	return (
		<div className="flex items-center gap-3">
			<Tooltip>
				<TooltipTrigger
					render={
						<span className="flex items-center gap-1.5 text-xs text-muted-foreground" tabIndex={0}>
							<span className={cn("size-2 rounded-full", usage.checker.online && !blocked ? "bg-safe" : "bg-risky")} aria-hidden />
							<span className="sr-only sm:not-sr-only">{!usage.checker.online ? "Checker offline" : blocked ? "Checking paused" : "Checker online"}</span>
						</span>
					}
				/>
				<TooltipContent>
					{!usage.checker.online
						? "The verification server is offline or not answering. Your checks are saved and will run when it’s back."
						: blocked
							? "The verification server can’t reach mail servers right now. Your checks are saved, aren’t charged while they wait, and continue automatically."
							: "The verification server is running."}
				</TooltipContent>
			</Tooltip>
			<Tooltip>
				<TooltipTrigger
					render={
						<div className="flex min-w-28 flex-col gap-1 sm:min-w-36" tabIndex={0} aria-label={`${usage.used} of ${usage.cap} free checks used today${left && left > 0 ? `, resets in ${untilText(left)}` : ""}`}>
							<span className="flex items-baseline justify-between gap-2 text-xs whitespace-nowrap text-muted-foreground">
								<span><b className="font-semibold text-foreground">{usage.used.toLocaleString("en-US")}</b> / {usage.cap.toLocaleString("en-US")} today</span>
								{left !== null && left > 0 && <span className="tabular-nums">↻ {untilText(left)}</span>}
							</span>
							<span className="h-1.5 overflow-hidden rounded-full bg-muted">
								<span className={cn("block h-full rounded-full", pct >= 100 ? "bg-destructive" : "bg-primary")} style={{ width: `${pct}%` }} />
							</span>
						</div>
					}
				/>
				<TooltipContent>
					{resetsAt
						? <>Free checks reset at {new Date(resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your time{left !== null && left > 0 ? `, in ${untilText(left)}` : ""}.{pct >= 100 ? " Waiting checks continue automatically then." : ""}</>
						: "Your free checks for today."}
				</TooltipContent>
			</Tooltip>
		</div>
	);
}
