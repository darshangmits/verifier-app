"use client";

import { useIsClient } from "@/lib/format";

/**
 * A date in the viewer's own time zone and locale. The server can't know
 * either, so it renders a neutral UTC form that is replaced after hydration.
 */
export function LocalTime({ value, mode = "datetime", className }: { value: Date | string; mode?: "datetime" | "date" | "time"; className?: string }) {
	const isClient = useIsClient();
	const d = typeof value === "string" ? new Date(value) : value;
	const iso = d.toISOString();
	const text = isClient
		? mode === "date"
			? d.toLocaleDateString()
			: mode === "time"
				? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
				: d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
		: mode === "date"
			? iso.slice(0, 10)
			: iso.slice(0, 16).replace("T", " ") + " UTC";
	return (
		<time dateTime={iso} className={className}>
			{text}
		</time>
	);
}
