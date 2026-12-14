"use client";

import { RouteError } from "@/components/app/route-error";
import { Logo } from "@/components/logo";

/** Errors on public pages (home, sign-in, shared results); the dashboard and admin have their own. */
export default function RootError(props: { error: Error & { digest?: string }; retry: () => void }) {
	return (
		<div className="flex min-h-svh flex-col items-center justify-center px-4">
			<Logo />
			<RouteError {...props} home="/" homeLabel="Go to the home page" />
		</div>
	);
}
