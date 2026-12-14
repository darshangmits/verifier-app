import "server-only";
import type { BetterAuthOptions } from "better-auth";

export function googleSignInEnabled(env: NodeJS.ProcessEnv = process.env) {
	return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

export function googleAuthOptions(env: NodeJS.ProcessEnv = process.env) {
	return {
		socialProviders: googleSignInEnabled(env) ? {
			google: {
				clientId: env.GOOGLE_CLIENT_ID!.trim(),
				clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
				prompt: "select_account",
				accessType: "online",
				requireEmailVerification: true,
			},
		} : {},
		account: {
			encryptOAuthTokens: true,
			accountLinking: {
				enabled: true,
				// Require verified provider email; retain Better Auth's local
				// email-verification gate before attaching to an existing user.
				trustedProviders: [],
				allowDifferentEmails: false,
			},
		},
	} satisfies BetterAuthOptions;
}
