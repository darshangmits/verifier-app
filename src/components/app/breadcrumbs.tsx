"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ADMIN_NAV, USER_NAV } from "@/components/app/app-sidebar";

/** Pages below a nav entry, by the segment after it. */
const CHILD_LABEL: Record<string, string> = {
	"/dashboard/jobs": "Results",
	"/admin/users": "User",
};

/** Where you are, in the header: the section, and the page within it when deeper. */
export function Breadcrumbs() {
	const pathname = usePathname();
	const nav = [...USER_NAV, ...ADMIN_NAV];
	// The longest nav entry that contains this page.
	const section = nav
		.filter((n) => pathname === n.href || (!n.exact && pathname.startsWith(n.href + "/")))
		.sort((a, b) => b.href.length - a.href.length)[0];
	if (!section) return null;
	const deeper = pathname !== section.href;
	return (
		<nav aria-label="Breadcrumb" className="hidden min-w-0 sm:block">
			<ol className="flex min-w-0 items-center gap-1.5 text-sm">
				<li className="flex min-w-0 items-center gap-1.5">
					<section.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
					{deeper ? (
						<Link href={section.href} className="truncate text-muted-foreground hover:text-foreground">{section.label}</Link>
					) : (
						<span className="truncate font-medium" aria-current="page">{section.label}</span>
					)}
				</li>
				{deeper && (
					<li className="flex min-w-0 items-center gap-1.5">
						<ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
						<span className="truncate font-medium" aria-current="page">{CHILD_LABEL[section.href] ?? "Details"}</span>
					</li>
				)}
			</ol>
		</nav>
	);
}
