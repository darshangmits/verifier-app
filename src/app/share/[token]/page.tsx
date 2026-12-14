import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobView } from "@/app/dashboard/jobs/[id]/job-view";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { findSharedJob } from "@/lib/jobs";

// Share links are private: keep them out of search engines and link previews' referrers.
export const metadata: Metadata = { title: "Shared results", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Read-only results behind a share link. No login, and nothing about the owner. */
export default async function SharedResultsPage({ params }: PageProps<"/share/[token]">) {
	const { token } = await params;
	const j = await findSharedJob(token);
	if (!j) notFound();
	return (
		<TooltipProvider>
			<div className="flex min-h-svh flex-col">
				<header className="border-b">
					<div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
						<Logo />
						<Link href="/signup" className={buttonVariants({ variant: "outline", size: "sm" })}>Check your own list free</Link>
					</div>
				</header>
				<main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
					<JobView jobId={j.id} name={j.name} kind={j.kind} columns={j.columns} createdAt={j.createdAt.toISOString()} share={{ token }} />
				</main>
			</div>
		</TooltipProvider>
	);
}
