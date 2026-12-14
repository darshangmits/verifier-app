import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const TONE = { safe: "text-safe", risky: "text-risky", invalid: "text-invalid", unknown: "text-unknown" } as const;

/** One number with its label and a line of context. */
export function StatTile({ label, value, sub, tone }: {
	label: string;
	value: number | string;
	sub?: React.ReactNode;
	/** Colour the number like a result (for safe / invalid counts). */
	tone?: keyof typeof TONE;
}) {
	return (
		<Card size="sm">
			<CardHeader>
				<CardDescription>{label}</CardDescription>
				<CardTitle className={cn("text-2xl font-semibold tabular-nums group-data-[size=sm]/card:text-2xl", tone && TONE[tone])}>
					{typeof value === "number" ? value.toLocaleString("en-US") : value}
				</CardTitle>
				{sub && <p className="text-xs text-muted-foreground">{sub}</p>}
			</CardHeader>
		</Card>
	);
}

export function StatTiles({ children, className }: { children: React.ReactNode; className?: string }) {
	return <div className={cn("grid grid-cols-2 gap-4 lg:grid-cols-4", className)}>{children}</div>;
}

/** The numbered circle in step-by-step lists. */
export function StepNumber({ n, className }: { n: number; className?: string }) {
	return (
		<span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground", className)} aria-hidden>
			{n}
		</span>
	);
}

/** Pill-shaped filter used above lists (History, Users, results). */
export function chipClass(active: boolean, className?: string) {
	return cn(
		"inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
		active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
		className,
	);
}
