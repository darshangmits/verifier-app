import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";

export default function ShareNotFound() {
	return (
		<div className="flex min-h-svh flex-col items-center justify-center gap-4 px-4 text-center">
			<Logo />
			<h1 className="text-xl font-semibold">This link doesn&apos;t work any more</h1>
			<p className="max-w-sm text-sm text-muted-foreground">The owner stopped sharing these results or deleted the list. Ask them for a new link.</p>
			<Link href="/" className={buttonVariants({ variant: "outline" })}>Go to Email Verifier</Link>
		</div>
	);
}
