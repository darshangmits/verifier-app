import { AlertCircle, AlertTriangle, Info, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** A failed action, next to the control that caused it. */
export function InlineError({ children, className }: { children: React.ReactNode; className?: string }) {
	return (
		<p role="alert" className={cn("flex gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive", className)}>
			<AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
			<span className="min-w-0">{children}</span>
		</p>
	);
}

const NOTICE = {
	warning: { icon: AlertTriangle, className: "border-warning/40 bg-warning/10", iconClass: "text-warning" },
	info: { icon: Info, className: "border-border bg-muted/50", iconClass: "text-muted-foreground" },
} as const;

/** A state worth knowing about that isn't an error: checking paused, limit reached… */
export function Notice({ tone = "info", children, className, live }: {
	tone?: keyof typeof NOTICE;
	children: React.ReactNode;
	className?: string;
	/** Announce changes to screen readers (for notices that update while the page is open). */
	live?: boolean;
}) {
	const t = NOTICE[tone];
	return (
		<div className={cn("flex gap-2.5 rounded-md border px-3 py-2 text-sm", t.className, className)} aria-live={live ? "polite" : undefined}>
			<t.icon className={cn("mt-0.5 size-4 shrink-0", t.iconClass)} aria-hidden />
			<div className="min-w-0 flex-1">{children}</div>
		</div>
	);
}

/** Nothing to show yet: say why and offer the next action. */
export function EmptyState({ icon: Icon, title, children, actions, className, bare }: {
	icon?: LucideIcon;
	title: string;
	children?: React.ReactNode;
	actions?: React.ReactNode;
	className?: string;
	/** Render without the card, inside an existing one. */
	bare?: boolean;
}) {
	const body = (
		<>
			{Icon && (
				<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
					<Icon className="size-5" aria-hidden />
				</span>
			)}
			<p className="font-medium">{title}</p>
			{children && <p className="max-w-sm text-sm text-muted-foreground">{children}</p>}
			{actions && <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div>}
		</>
	);
	const cls = "flex flex-col items-center gap-1.5 px-6 py-10 text-center";
	return bare ? <div className={cn(cls, className)}>{body}</div> : <Card className={cn(cls, className)}>{body}</Card>;
}
