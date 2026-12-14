import type { Metadata } from "next";
import Link from "next/link";
import { ResetForm } from "./reset-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
	const { token, error } = await searchParams;
	if (error || typeof token !== "string") {
		return (
			<Card>
				<CardHeader>
					<CardTitle className="text-xl">That link didn’t work</CardTitle>
					<CardDescription>The reset link has expired or was already used.</CardDescription>
				</CardHeader>
				<CardContent>
					<Link href="/forgot-password" className="text-sm font-medium underline-offset-4 hover:underline">
						Send a new reset link
					</Link>
				</CardContent>
			</Card>
		);
	}
	return <ResetForm token={token} />;
}
