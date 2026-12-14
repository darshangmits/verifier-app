import type { Metadata } from "next";
import { ResendButton } from "./resend-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Confirm your email" };

export default async function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
	const { email, error } = await searchParams;
	const address = typeof email === "string" ? email : "";
	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-xl">{error ? "That link didn't work" : "Check your inbox"}</CardTitle>
				<CardDescription>
					{error
						? "The confirmation link has expired or was already used. Send yourself a new one."
						: address
							? <>We sent a confirmation link to <b className="text-foreground">{address}</b>. Click it to finish signing up.</>
							: "We sent you a confirmation link. Click it to finish signing up."}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-3 text-sm text-muted-foreground">
				<p>Can’t find it? Check your spam folder, or send it again.</p>
				<ResendButton email={address} />
			</CardContent>
		</Card>
	);
}
