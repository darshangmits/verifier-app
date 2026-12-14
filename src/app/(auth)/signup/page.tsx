import type { Metadata } from "next";
import { googleSignInError } from "@/lib/auth-navigation";
import { googleSignInEnabled } from "@/lib/google-auth";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Sign up" };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
	const params = await searchParams;
	return <SignupForm googleEnabled={googleSignInEnabled()} initialError={googleSignInError(params.error)} />;
}
