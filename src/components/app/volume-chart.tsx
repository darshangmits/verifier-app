"use client";

import { useState } from "react";
import { useIsClient } from "@/lib/format";

/** Single-series column chart of checks per day, with a hover tooltip per column. */
export function VolumeChart({ data, label = "checks" }: { data: { day: string; n: number }[]; label?: string }) {
	const [hover, setHover] = useState<number | null>(null);
	const isClient = useIsClient();
	const max = Math.max(1, ...data.map((d) => d.n));
	const fmt = (day: string) => (isClient ? new Date(day + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" }) : day.slice(5));
	const total = data.reduce((a, d) => a + d.n, 0);
	return (
		<div>
			<div className="relative flex h-36 items-end gap-1" onMouseLeave={() => setHover(null)}>
				{/* recessive gridline at the max value */}
				<div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" />
				<span className="pointer-events-none absolute -top-2 right-0 bg-card pl-1 text-2xs text-muted-foreground">{max.toLocaleString("en-US")}</span>
				{data.map((d, i) => (
					<div key={d.day} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)}>
						<div
							className="w-full rounded-t-[4px] bg-primary/80 transition-colors hover:bg-primary"
							style={{ height: d.n ? `${Math.max(3, (100 * d.n) / max)}%` : "2px", opacity: d.n ? 1 : 0.25 }}
						/>
						{hover === i && (
							<div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs text-background">
								{fmt(d.day)}: {d.n.toLocaleString("en-US")} {label}
							</div>
						)}
					</div>
				))}
			</div>
			<div className="mt-1.5 flex justify-between text-2xs text-muted-foreground">
				<span>{data[0] && fmt(data[0].day)}</span>
				<span>{total.toLocaleString("en-US")} {label} in {data.length} days</span>
				<span>{data.at(-1) && fmt(data.at(-1)!.day)}</span>
			</div>
		</div>
	);
}
