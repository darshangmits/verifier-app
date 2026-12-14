import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
	return (
		<div className="flex min-h-svh flex-col items-center justify-center gap-4 px-4 text-center">
			<Logo />
			<p className="mt-4 font-mono text-sm font-semibold text-primary">404</p>
			<h1 className="text-2xl font-semibold tracking-tight">This page doesn’t exist</h1>
			<p className="max-w-sm text-sm text-muted-foreground">The link may be old or mistyped. If you were looking for a list, you’ll find it under History.</p>
			<div className="mt-2 flex flex-wrap justify-center gap-2">
				<Link href="/dashboard" className={buttonVariants()}>Open dashboard</Link>
				<Link href="/" className={buttonVariants({ variant: "outline" })}>Home page</Link>
			</div>
		</div>
	);
}
