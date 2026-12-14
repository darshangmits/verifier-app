import type { Metadata } from "next";
import Link from "next/link";
import { contactEmail } from "@/lib/site";

export const metadata: Metadata = { title: "Terms of use", description: "The rules for using Email Verifier." };

const UPDATED = "10 October 2026";

export default function TermsPage() {
	const email = contactEmail();
	const contact = email ? <a href={`mailto:${email}`}>{email}</a> : "the site owner";
	return (
		<>
			<h1>Terms of use</h1>
			<p>Last updated {UPDATED}. By using this site you agree to these terms.</p>

			<h2>The service</h2>
			<p>
				Email Verifier checks whether email addresses exist. It is free, with a fair-use daily limit per account that may change.
				We may change, pause or stop the service at any time.
			</p>

			<h2>Fair use</h2>
			<ul>
				<li>Check only addresses you have a legitimate reason to contact, such as your own customers, subscribers or leads.</li>
				<li>Don&apos;t use the site to help send spam, to harvest or guess addresses, or to break the law.</li>
				<li>Don&apos;t try to get around the daily limits, for example with several accounts, or disrupt the service.</li>
				<li>You&apos;re responsible for having the right to upload the lists you upload.</li>
			</ul>
			<p>We may limit or suspend accounts that break these rules.</p>

			<h2>Results</h2>
			<p>
				A result reflects what the mail server said at the moment of the check. Servers can refuse to answer, accept every address, or change later,
				so results are not guaranteed. Re-check older lists before sending.
			</p>

			<h2>No warranty</h2>
			<p>
				The service is provided as is, without warranties of any kind. As far as the law allows, we are not liable for losses from using it,
				including bounced or undelivered email.
			</p>

			<h2>Your data</h2>
			<p>How we handle your data is described in the <Link href="/privacy">privacy page</Link>.</p>

			<h2>Changes</h2>
			<p>We may update these terms. The date at the top shows the latest version; continuing to use the site means you accept it.</p>

			<h2>Contact</h2>
			<p>Questions or reports of misuse: {contact}.</p>
		</>
	);
}
