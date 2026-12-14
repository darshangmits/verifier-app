import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_LIMITS } from "@/lib/public-check";
import { contactEmail } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy", description: "What Email Verifier stores, why, and for how long." };

const UPDATED = "10 October 2026";

export default function PrivacyPage() {
	const email = contactEmail();
	const contact = email ? <a href={`mailto:${email}`}>{email}</a> : "the site owner";
	return (
		<>
			<h1>Privacy</h1>
			<p>Last updated {UPDATED}. This page explains, in plain language, what this site stores and why.</p>

			<h2>How a check works</h2>
			<p>
				To check an address we look up its domain&apos;s mail servers and ask them whether the mailbox exists, then disconnect before any message is sent.
				The owner of the address is never emailed or notified.
			</p>

			<h2>What we store</h2>
			<ul>
				<li><strong>Your account:</strong> name, email address and a hashed password, or your Google account&apos;s name and email if you sign in with Google. Two-factor settings if you turn them on.</li>
				<li><strong>Sign-in sessions:</strong> the IP address and browser of each session, to keep you signed in and to protect the account.</li>
				<li><strong>Your lists and results:</strong> the addresses you check, the other columns you upload with them (for example name or company), and each result.</li>
				<li><strong>Usage:</strong> how many checks you run each day, to apply the free daily limit, and a log of account activity such as sign-ins and list uploads.</li>
				<li><strong>Bounce reports</strong> you choose to submit, to measure accuracy.</li>
				<li><strong>API keys and webhooks</strong> you create. Keys are stored hashed.</li>
			</ul>

			<h2>Checks from the home page</h2>
			<p>
				Without an account, the home page allows {PUBLIC_LIMITS.perIp} checks a day. To count them we store a one-way hash of your IP address, not the address itself.
				Addresses checked there are deleted after {PUBLIC_LIMITS.keepDays} days.
			</p>

			<h2>Google Sheets</h2>
			<p>
				If you connect Google Sheets, the site can open only the spreadsheets you pick in Google&apos;s file picker (the <code>drive.file</code> permission).
				It cannot see the rest of your Google Drive. It reads the picked sheet and, if you choose, writes results to new columns after your data.
				You can disconnect at any time from Account settings or from your Google account&apos;s security page.
			</p>

			<h2>Who can see your data</h2>
			<ul>
				<li>Your lists are visible only to you, and to people you send a share link to. You can turn a share link off at any time.</li>
				<li>Site administrators can see account details and usage to run the service and prevent abuse.</li>
				<li>We don&apos;t sell your data or use it for advertising.</li>
			</ul>

			<h2>How long we keep it</h2>
			<ul>
				<li>Lists and results stay until you delete them. Deleting a list deletes its results.</li>
				<li>Home-page checks are deleted after {PUBLIC_LIMITS.keepDays} days.</li>
				<li>You can delete your whole account and everything in it from Account settings. It takes effect immediately.</li>
			</ul>

			<h2>Emails we send</h2>
			<p>Only emails about your account: address confirmation, password resets, and list-finished notices you can turn off when starting a list.</p>

			<h2>Cookies</h2>
			<p>Sign-in cookies keep you signed in. The site also remembers a few choices in your browser, such as light or dark mode. There are no tracking or advertising cookies.</p>

			<h2>Questions</h2>
			<p>Contact {contact}. See also the <Link href="/terms">terms of use</Link>.</p>
		</>
	);
}
