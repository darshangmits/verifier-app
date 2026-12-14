import Link from "next/link";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
	return (
		<div className="relative flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/40 p-4 sm:p-8">
			<ThemeToggle className="absolute top-4 right-4" />
			<Logo />
			<div className="w-full max-w-sm">{children}</div>
			<nav aria-label="Site" className="flex gap-4 text-xs text-muted-foreground">
				<Link href="/privacy" className="underline-offset-4 hover:text-foreground hover:underline">Privacy</Link>
				<Link href="/terms" className="underline-offset-4 hover:text-foreground hover:underline">Terms</Link>
			</nav>
		</div>
	);
}
