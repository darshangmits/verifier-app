import Link from "next/link";
import { contactEmail } from "@/lib/site";

/** Footer for public pages: legal pages, contact, and the API. */
export function SiteFooter({ signedIn }: { signedIn: boolean }) {
	const email = contactEmail();
	const link = "underline-offset-4 hover:text-foreground hover:underline";
	return (
		<footer className="border-t">
			<div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-6 text-xs text-muted-foreground sm:px-6">
				<p>Email Verifier · free to use</p>
				<nav aria-label="Site" className="flex flex-wrap gap-x-5 gap-y-2">
					<Link href="/privacy" className={link}>Privacy</Link>
					<Link href="/terms" className={link}>Terms</Link>
					{email && <a href={`mailto:${email}`} className={link}>Contact</a>}
					<Link href={signedIn ? "/dashboard/developers" : "/signup"} className={link}>API for developers</Link>
				</nav>
			</div>
		</footer>
	);
}
