import { Code2, FileSpreadsheet, ShieldCheck, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/app/feedback";
import { SiteFooter } from "@/components/app/site-footer";
import { StepNumber } from "@/components/app/stat-tile";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { PUBLIC_LIMITS } from "@/lib/public-check";
import { getSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ExampleResults } from "./example-results";
import { PublicCheck } from "./public-check";

export const metadata: Metadata = {
	title: { absolute: "Email Verifier: check if an email address exists, free" },
	description: "Find out whether an email address exists before you send. Check one address or a whole list, free, without sending any email.",
};

const STEPS = [
	{ title: "Spelling and domain", text: "We catch typos like gmial.com, temporary addresses and domains that can't receive email, without using a check." },
	{ title: "The mail server", text: "We look up the domain's mail servers and connect to them, the same way any email would be delivered." },
	{ title: "The mailbox", text: "We ask the server whether the mailbox exists, then hang up before anything is sent. The person is never contacted." },
	{ title: "Catch-all test", text: "Some domains say yes to every address. We test a made-up one too, so a yes that means nothing is marked risky." },
];

const FEATURES = [
	{ icon: FileSpreadsheet, title: "Clean whole lists", text: "Upload CSV or Excel, or pick a Google Sheet. Your columns stay with each contact; download the usable ones." },
	{ icon: Sparkles, title: "2,000 free checks a day", text: "Typos, duplicates and throwaway addresses are skipped for free, and earlier results are reused." },
	{ icon: Code2, title: "API and webhooks", text: "Check addresses from your own app, and get a webhook call when a list finishes." },
	{ icon: ShieldCheck, title: "Your data stays yours", text: "Every account is private. Lists are only visible to you, and you can delete them any time." },
];

const FAQ = [
	{ q: "Is anything sent to the address?", a: "No. We talk to the mail server only up to the point where it says whether the mailbox exists, then stop. No email is delivered and the owner isn't notified." },
	{ q: "What do the results mean?", a: "Safe: the mailbox exists. Invalid: it doesn't, so leave it out. Risky: the domain accepts every address (catch-all) or it's a shared address like info@, so it can't be confirmed. Unknown: the server didn't give a clear answer; try again later." },
	{ q: "Why are some addresses unknown?", a: "Some providers, especially Microsoft, Yahoo and a few ISPs, limit or refuse these checks. We say so rather than guess. Re-checking an hour or more later often helps." },
	{ q: "How accurate is it?", a: "A safe result means the mail server confirmed the mailbox at that moment. Mailboxes can be closed later, so re-check older lists before sending. You can report bounces from the dashboard to see accuracy for your own lists." },
	{ q: "Is it really free?", a: `Yes. Without an account you get ${PUBLIC_LIMITS.perIp} checks a day on this page. With a free account you get 2,000 a day, list uploads, history and the API.` },
	{ q: "What happens to addresses I check here?", a: `Checks from this page are kept for ${PUBLIC_LIMITS.keepDays} days, then deleted. With an account, your lists stay until you delete them.` },
];

export default async function Home({ searchParams }: PageProps<"/">) {
	const [session, params] = await Promise.all([getSession(), searchParams]);
	return (
		<div className="flex min-h-svh flex-col">
			<header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
				<Logo />
				<nav className="flex items-center gap-2">
					<ThemeToggle />
					{session ? (
						<Link href="/dashboard" className={buttonVariants()}>Open dashboard</Link>
					) : (
						<>
							<Link href="/login" className={buttonVariants({ variant: "ghost" })}>Log in</Link>
							<Link href="/signup" className={buttonVariants()}>Sign up free</Link>
						</>
					)}
				</nav>
			</header>
			<main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 sm:px-6">
				{params.deleted === "1" && !session && (
					<Notice className="mx-auto mt-2 w-full max-w-xl" live>Your account and all its data were deleted. Thanks for using Email Verifier.</Notice>
				)}
				<section className="py-14 text-center sm:py-20">
					<h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Check if an email address exists before you send</h1>
					<p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
						Cut bounces and protect your sender reputation. Try one address now, or sign up to clean whole lists, free.
					</p>
					<div className="mt-8">
						{session ? (
							<Link href="/dashboard/verify" className={cn(buttonVariants(), "h-11 px-6 text-base")}>Check an address</Link>
						) : (
							<PublicCheck perIp={PUBLIC_LIMITS.perIp} />
						)}
					</div>
				</section>

				<section className="border-t py-14" aria-labelledby="results">
					<h2 id="results" className="text-center text-2xl font-semibold tracking-tight">Clear answers, and what to do next</h2>
					<p className="mx-auto mt-2 max-w-xl text-center text-muted-foreground">Every address gets a result, the reason, and a next step. Lists get a breakdown you can filter and download.</p>
					<div className="mt-8">
						<ExampleResults />
					</div>
				</section>

				<section className="border-t py-14" aria-labelledby="how">
					<h2 id="how" className="text-center text-2xl font-semibold tracking-tight">How a check works</h2>
					<ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
						{STEPS.map((s, i) => (
							<li key={s.title} className="rounded-xl border bg-card p-5">
								<StepNumber n={i + 1} />
								<h3 className="mt-3 font-semibold">{s.title}</h3>
								<p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
							</li>
						))}
					</ol>
				</section>

				<section className="border-t py-14" aria-labelledby="features">
					<h2 id="features" className="text-center text-2xl font-semibold tracking-tight">Free, for one address or ten thousand</h2>
					<div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
						{FEATURES.map((f) => (
							<div key={f.title} className="rounded-xl border bg-card p-5">
								<f.icon className="size-5 text-primary" />
								<h3 className="mt-3 font-semibold">{f.title}</h3>
								<p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
							</div>
						))}
					</div>
				</section>

				<section className="border-t py-14" aria-labelledby="faq">
					<h2 id="faq" className="text-center text-2xl font-semibold tracking-tight">Questions</h2>
					<div className="mx-auto mt-8 grid max-w-3xl gap-2">
						{FAQ.map((f) => (
							<details key={f.q} className="group rounded-lg border bg-card px-4 py-3">
								<summary className="cursor-pointer list-none font-medium marker:hidden">
									<span className="flex items-center justify-between gap-4">
										{f.q}
										<span className="text-muted-foreground transition-transform group-open:rotate-45" aria-hidden>+</span>
									</span>
								</summary>
								<p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
							</details>
						))}
					</div>
				</section>

				{!session && (
					<section className="mb-16 rounded-2xl border bg-muted/40 px-6 py-10 text-center">
						<h2 className="text-2xl font-semibold tracking-tight">Ready to clean a list?</h2>
						<p className="mx-auto mt-2 max-w-lg text-muted-foreground">Sign up free. Upload a CSV, Excel file or Google Sheet and download the addresses that are safe to send to.</p>
						<Link href="/signup" className={cn(buttonVariants(), "mt-6 h-11 px-6 text-base")}>Create a free account</Link>
					</section>
				)}
			</main>
			<SiteFooter signedIn={!!session} />
		</div>
	);
}
