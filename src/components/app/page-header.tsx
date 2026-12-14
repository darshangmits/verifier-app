/** Title, one line of context, and the page's main actions. */
export function PageHeader({ title, description, extra, actions }: {
	title: string;
	description?: React.ReactNode;
	/** More context under the description, e.g. where results are synced. */
	extra?: React.ReactNode;
	actions?: React.ReactNode;
}) {
	return (
		<div className="mb-6 flex flex-wrap items-end justify-between gap-4">
			<div className="min-w-0">
				<h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
				{description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
				{extra}
			</div>
			{actions && <div className="flex flex-wrap gap-2">{actions}</div>}
		</div>
	);
}
