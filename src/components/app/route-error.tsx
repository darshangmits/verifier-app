"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

/** Body of an error.tsx boundary: what happened, a retry, and a way out. */
export function RouteError({ error, retry, home = "/dashboard", homeLabel = "Back to overview" }: {
	error: Error & { digest?: string };
	retry: () => void;
	home?: string;
	homeLabel?: string;
}) {
	useEffect(() => {
		console.error(error);
	}, [error]);
	return (
		<div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
			<span className="flex size-11 items-center justify-center rounded-full bg-invalid-subtle text-invalid">
				<AlertTriangle className="size-5" />
			</span>
			<h1 className="text-lg font-semibold">Something went wrong</h1>
			<p className="text-sm text-muted-foreground">
				This page couldn’t load. It’s usually temporary, for example while the database wakes up. Your lists and results are safe.
			</p>
			<div className="mt-2 flex flex-wrap justify-center gap-2">
				<Button onClick={() => retry()}>
					<RotateCcw /> Try again
				</Button>
				<Link href={home} className={buttonVariants({ variant: "outline" })}>{homeLabel}</Link>
			</div>
			{error.digest && <p className="mt-2 font-mono text-2xs text-muted-foreground">Reference: {error.digest}</p>}
		</div>
	);
}
