import { FileSpreadsheet, History, MailSearch } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmptyState, InlineError, Notice } from "@/components/app/feedback";
import { NativeSelect } from "@/components/app/native-select";
import { CardSkeleton, StatTilesSkeleton } from "@/components/app/skeletons";
import { StatTile, StatTiles, StepNumber, chipClass } from "@/components/app/stat-tile";
import { NextStepLabel, StatusBadge, SummaryBar } from "@/components/app/status";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { NextStep, RowStatus } from "@/lib/results";

export const metadata: Metadata = { title: "Design system", robots: { index: false } };

const SWATCHES: { name: string; cls: string; note?: string }[] = [
	{ name: "primary", cls: "bg-primary", note: "Brand: buttons, links, focus, selected chips" },
	{ name: "foreground", cls: "bg-foreground" },
	{ name: "muted", cls: "bg-muted" },
	{ name: "border", cls: "bg-border" },
	{ name: "destructive", cls: "bg-destructive", note: "Errors and destructive actions" },
	{ name: "safe / success", cls: "bg-safe" },
	{ name: "risky / warning", cls: "bg-risky" },
	{ name: "invalid", cls: "bg-invalid" },
	{ name: "unknown", cls: "bg-unknown" },
];

const TYPE: { role: string; cls: string; sample: string }[] = [
	{ role: "Display (landing hero)", cls: "text-4xl font-semibold tracking-tight", sample: "Check before you send" },
	{ role: "Page title", cls: "text-2xl font-semibold tracking-tight", sample: "History" },
	{ role: "Section title", cls: "text-lg font-semibold", sample: "Recent activity" },
	{ role: "Stat value", cls: "text-2xl font-semibold tabular-nums", sample: "12,480" },
	{ role: "Body", cls: "text-sm", sample: "Check whether email addresses exist before you send to them." },
	{ role: "Caption", cls: "text-xs text-muted-foreground", sample: "of 2,000 free per day" },
	{ role: "Smallest (text-2xs)", cls: "text-2xs font-bold tracking-wide text-muted-foreground uppercase", sample: "Table heading" },
];

const STATUSES: RowStatus[] = ["safe", "risky", "invalid", "unknown", "queued", "running", "skipped", "duplicate", "failed", "cancelled"];
const STEPS: NextStep[] = ["Send", "Send with care", "Fix typo", "Re-check later", "Remove"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section className="mt-10">
			<h2 className="mb-4 text-lg font-semibold">{title}</h2>
			{children}
		</section>
	);
}

/** Every token and shared component in one place. Development only. */
export default function DesignSystemPage() {
	if (process.env.NODE_ENV === "production") notFound();
	return (
		<TooltipProvider>
			<div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
				<div className="flex items-center justify-between">
					<Logo />
					<ThemeToggle />
				</div>
				<h1 className="mt-8 text-2xl font-semibold tracking-tight">Design system</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					Tokens live in <code>src/app/globals.css</code>; shared pieces in <code>src/components/app</code>. Switch the theme to check both modes.
				</p>

				<Section title="Colour">
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						{SWATCHES.map((s) => (
							<div key={s.name} className="flex items-center gap-3 rounded-lg border p-3">
								<span className={`size-10 shrink-0 rounded-md ring-1 ring-foreground/10 ${s.cls}`} />
								<div className="min-w-0">
									<p className="font-mono text-xs">{s.name}</p>
									{s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
								</div>
							</div>
						))}
					</div>
				</Section>

				<Section title="Type">
					<div className="divide-y rounded-lg border">
						{TYPE.map((t) => (
							<div key={t.role} className="grid gap-1 p-3 sm:grid-cols-[12rem_1fr] sm:items-baseline">
								<p className="font-mono text-xs text-muted-foreground">{t.role}</p>
								<p className={t.cls}>{t.sample}</p>
							</div>
						))}
					</div>
				</Section>

				<Section title="Results">
					<div className="flex flex-wrap gap-2">{STATUSES.map((s) => <StatusBadge key={s} status={s} />)}</div>
					<div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">{STEPS.map((s) => <NextStepLabel key={s} step={s} />)}</div>
					<SummaryBar counts={{ safe: 612, risky: 148, unknown: 31, invalid: 169, skipped: 40, queued: 20 }} className="mt-6" />
				</Section>

				<Section title="Actions and inputs">
					<div className="flex flex-wrap items-center gap-2">
						<Button>Primary</Button>
						<Button variant="outline">Outline</Button>
						<Button variant="secondary">Secondary</Button>
						<Button variant="ghost">Ghost</Button>
						<Button variant="destructive">Destructive</Button>
						<Button variant="link">Link</Button>
					</div>
					<div className="mt-4 flex flex-wrap items-center gap-2">
						<span className={chipClass(true)}>All <span className="font-normal opacity-70">1,000</span></span>
						<span className={chipClass(false)}>Safe <span className="font-normal opacity-70">612</span></span>
						<span className={chipClass(false)}>Risky <span className="font-normal opacity-70">148</span></span>
					</div>
					<div className="mt-4 flex flex-wrap items-center gap-3">
						<Input placeholder="name@example.com" className="h-9 w-64" />
						<NativeSelect defaultValue="30"><option value="7">Last 7 days</option><option value="30">Last 30 days</option></NativeSelect>
					</div>
				</Section>

				<Section title="Numbers and steps">
					<StatTiles>
						<StatTile label="Checked today" value={420} sub="of 2,000 free per day" />
						<StatTile label="Checked in total" value={12480} sub="310 more skipped for free" />
						<StatTile label="Safe" value={8120} sub="65% of checked" tone="safe" />
						<StatTile label="Invalid" value={2010} sub="16% of checked" tone="invalid" />
					</StatTiles>
					<div className="mt-4 flex gap-3">{[1, 2, 3].map((n) => <StepNumber key={n} n={n} />)}</div>
				</Section>

				<Section title="Feedback">
					<div className="grid gap-3">
						<InlineError>Could not start the check. Please try again.</InlineError>
						<Notice tone="warning"><span className="font-medium">Checking is paused</span> because our server can&apos;t reach mail servers right now.</Notice>
						<Notice>12 addresses couldn&apos;t be checked because their mail servers didn&apos;t respond.</Notice>
						<div className="grid gap-3 sm:grid-cols-2">
							<EmptyState icon={History} title="No checks yet" actions={<><Button variant="outline"><MailSearch /> Single check</Button><Button><FileSpreadsheet /> Bulk check</Button></>}>
								Start with one address or upload a list.
							</EmptyState>
							<Card>
								<CardHeader>
									<CardTitle>Card</CardTitle>
									<CardDescription>Title, description, content.</CardDescription>
								</CardHeader>
								<CardContent className="text-sm text-muted-foreground">Cards group one task or one set of numbers.</CardContent>
							</Card>
						</div>
					</div>
				</Section>

				<Section title="Loading">
					<StatTilesSkeleton />
					<CardSkeleton className="mt-4" />
				</Section>
			</div>
		</TooltipProvider>
	);
}
