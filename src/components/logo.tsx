import { MailCheck } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
	return (
		<Link href={href} className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
			<span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
				<MailCheck className="size-4" />
			</span>
			Email Verifier
		</Link>
	);
}
