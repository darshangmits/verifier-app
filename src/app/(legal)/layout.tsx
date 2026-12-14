import { SiteFooter } from "@/components/app/site-footer";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { Logo } from "@/components/logo";
import { getSession } from "@/lib/session";

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
	const session = await getSession();
	return (
		<div className="flex min-h-svh flex-col">
			<header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
				<Logo />
				<ThemeToggle />
			</header>
			<main className="mx-auto w-full max-w-2xl flex-1 px-4 pt-6 pb-16 sm:px-6">
				<article className="text-sm leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline-offset-4 [&_a:hover]:underline [&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-foreground [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:mt-1.5 [&_p]:mt-3 [&_strong]:font-medium [&_strong]:text-foreground [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
					{children}
				</article>
			</main>
			<SiteFooter signedIn={!!session} />
		</div>
	);
}
