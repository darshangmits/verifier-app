import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Loading shapes for loading.tsx files: same outlines as the real pages, so nothing jumps when data arrives. */

export function PageHeaderSkeleton({ actions = false }: { actions?: boolean }) {
	return (
		<div className="mb-6 flex flex-wrap items-end justify-between gap-4" aria-hidden>
			<div className="grid gap-2">
				<Skeleton className="h-7 w-48" />
				<Skeleton className="h-4 w-72 max-w-full" />
			</div>
			{actions && (
				<div className="flex gap-2">
					<Skeleton className="h-9 w-28" />
					<Skeleton className="h-9 w-28" />
				</div>
			)}
		</div>
	);
}

export function StatTilesSkeleton({ count = 4 }: { count?: number }) {
	return (
		<div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-hidden>
			{Array.from({ length: count }, (_, i) => (
				<Card key={i} size="sm">
					<CardHeader className="gap-2">
						<Skeleton className="h-3.5 w-24" />
						<Skeleton className="h-7 w-16" />
						<Skeleton className="h-3 w-28" />
					</CardHeader>
				</Card>
			))}
		</div>
	);
}

export function CardSkeleton({ lines = 3, className }: { lines?: number; className?: string }) {
	return (
		<Card className={className} aria-hidden>
			<CardHeader className="gap-2">
				<Skeleton className="h-5 w-40" />
				<Skeleton className="h-3.5 w-64 max-w-full" />
			</CardHeader>
			<CardContent className="grid gap-3">
				{Array.from({ length: lines }, (_, i) => (
					<Skeleton key={i} className="h-4" style={{ width: `${90 - i * 15}%` }} />
				))}
			</CardContent>
		</Card>
	);
}

export function TableSkeleton({ rows = 8, className }: { rows?: number; className?: string }) {
	return (
		<Card className={cn("py-0", className)} aria-hidden>
			<div className="flex gap-4 border-b px-4 py-3">
				<Skeleton className="h-3.5 w-32" />
				<Skeleton className="ml-auto h-3.5 w-20" />
				<Skeleton className="h-3.5 w-24" />
			</div>
			{Array.from({ length: rows }, (_, i) => (
				<div key={i} className="flex items-center gap-4 border-b px-4 py-3 last:border-b-0">
					<div className="grid flex-1 gap-1.5">
						<Skeleton className="h-4 w-1/2" />
						<Skeleton className="h-3 w-1/3" />
					</div>
					<Skeleton className="h-5 w-16 rounded-full" />
				</div>
			))}
		</Card>
	);
}

/** Announces the wait to screen readers once; the shapes above are hidden from them. */
export function LoadingRegion({ label = "Loading", children }: { label?: string; children: React.ReactNode }) {
	return (
		<div role="status" aria-busy="true">
			<span className="sr-only">{label}…</span>
			{children}
		</div>
	);
}

/** Header plus one or two cards: forms and settings pages. */
export function FormPageSkeleton() {
	return (
		<LoadingRegion>
			<PageHeaderSkeleton />
			<div className="grid gap-4">
				<CardSkeleton lines={2} />
				<CardSkeleton lines={4} />
			</div>
		</LoadingRegion>
	);
}

/** Header, filter row and a table: history, users, activity. */
export function ListPageSkeleton() {
	return (
		<LoadingRegion>
			<PageHeaderSkeleton />
			<div className="mb-3 flex flex-wrap items-center justify-between gap-3" aria-hidden>
				<div className="flex gap-1.5">
					{[48, 56, 48, 96].map((w, i) => <Skeleton key={i} className="h-7 rounded-full" style={{ width: w }} />)}
				</div>
				<Skeleton className="h-9 w-full sm:w-64" />
			</div>
			<TableSkeleton />
		</LoadingRegion>
	);
}

/** Overview and admin platform: tiles, two cards, a list. */
export function DashboardSkeleton() {
	return (
		<LoadingRegion>
			<PageHeaderSkeleton actions />
			<StatTilesSkeleton />
			<div className="mt-4 grid gap-4 lg:grid-cols-5">
				<CardSkeleton lines={5} className="lg:col-span-3" />
				<CardSkeleton lines={2} className="lg:col-span-2" />
			</div>
			<TableSkeleton rows={4} className="mt-4" />
		</LoadingRegion>
	);
}
