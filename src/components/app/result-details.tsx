"use client";

import { useState } from "react";
import type { Summary } from "@/lib/results";
import { cn } from "@/lib/utils";

function YesNo({ v, good }: { v: boolean | null; good: boolean }) {
	if (v === null) return <span className="text-muted-foreground">—</span>;
	const ok = good ? v : !v;
	return <span className={cn("font-medium", ok ? "text-safe" : "text-invalid")}>{v ? "Yes" : "No"}</span>;
}

/** Every check for one address, grouped, plus the raw engine answer on demand. */
export function ResultDetails({
	row,
	contact,
	className,
}: {
	row: Summary & { id: number; email: string };
	contact?: [string, string][];
	className?: string;
}) {
	const [raw, setRaw] = useState<string | null>(null);
	const groups: [string, [string, React.ReactNode][]][] = [];
	if (contact?.length) groups.push(["Contact", contact.map(([k, v]) => [k, v || "—"])]);
	groups.push([
		"Mailbox",
		[
			["Recipient check passed", <YesNo key="d" v={row.deliverable} good />],
			["Catch-all domain", <YesNo key="c" v={row.catchAll} good={false} />],
			["Inbox full", <YesNo key="f" v={row.fullInbox} good={false} />],
			["Disabled", <YesNo key="x" v={row.disabled} good={false} />],
		],
	]);
	groups.push([
		"Address",
		[
			["Disposable", <YesNo key="dp" v={row.disposable} good={false} />],
			["Shared role address", <YesNo key="r" v={row.role} good={false} />],
			["Free provider (Gmail, Yahoo…)", row.free === null ? "—" : row.free ? "Yes" : "No"],
			["Suggested fix", row.suggestion ?? "—"],
		],
	]);
	groups.push([
		"Mail server",
		[
			["Server", row.mailServer ?? "—"],
			["Checked in", row.seconds === null ? "—" : `${row.seconds.toFixed(1)} s`],
			["Server reply", row.serverReply ?? "—"],
		],
	]);

	return (
		<div className={className}>
			<div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
				{groups.map(([title, items]) => (
					<div key={title}>
						<h4 className="mb-2 text-2xs font-bold tracking-wide text-muted-foreground uppercase">{title}</h4>
						<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
							{items.map(([k, v]) => (
								<div key={k} className="contents">
									<dt className="text-muted-foreground">{k}</dt>
									<dd className="break-words">{v}</dd>
								</div>
							))}
						</dl>
					</div>
				))}
			</div>
			<button
				type="button"
				className="mt-4 text-xs text-muted-foreground underline-offset-4 hover:underline"
				onClick={async () => {
					if (raw !== null) return setRaw(null);
					const r = await fetch(`/api/tasks/${row.id}`).then((x) => x.json());
					setRaw(JSON.stringify(r.result, null, 2));
				}}
			>
				{raw === null ? "Show raw data" : "Hide raw data"}
			</button>
			{raw !== null && <pre className="mt-2 max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">{raw}</pre>}
		</div>
	);
}
