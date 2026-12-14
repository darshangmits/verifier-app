import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { protectedAdminPlugin } from "@/lib/admin-plugin";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { sendActionEmail } from "@/lib/mail";
import { authIpOptions } from "@/lib/auth-ip";
import { googleAuthOptions } from "@/lib/google-auth";
import { safeAuthRedirect } from "@/lib/auth-navigation";

const adminEmails = new Set(
	(process.env.ADMIN_EMAILS || "")
		.split(",")
		.map((e) => e.trim().toLowerCase())
		.filter(Boolean),
);

/** Paths after which the plugin replaces the session cookie; logged as security changes, not logins. */
const TWO_FACTOR_EVENTS: Record<string, string> = {
	"/two-factor/verify-totp": "two_factor_enabled",
	"/two-factor/disable": "two_factor_disabled",
	"/two-factor/generate-backup-codes": "backup_codes_regenerated",
};

/** Social sign-in paths; the two-factor plugin only challenges password sign-ins. */
const SOCIAL_SIGN_IN_PATHS = new Set(["/callback/:id", "/sign-in/social"]);
const TWO_FACTOR_CHALLENGE_SECONDS = 600;

type AfterHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Swap the session a Google sign-in just created for the same code challenge
 * the two-factor plugin opens after a password sign-in, so the login page's
 * code step (and /two-factor/verify-*) completes it.
 */
async function challengeSocialSignIn(ctx: AfterHookContext) {
	const data = ctx.context.newSession;
	if (!data?.user.twoFactorEnabled) return;
	deleteSessionCookie(ctx, true);
	await ctx.context.internalAdapter.deleteSession(data.session.token);
	ctx.context.setNewSession(null);
	const cookie = ctx.context.createAuthCookie("two_factor", { maxAge: TWO_FACTOR_CHALLENGE_SECONDS });
	const identifier = `2fa-${generateRandomString(20)}`;
	const expiresAt = new Date(Date.now() + TWO_FACTOR_CHALLENGE_SECONDS * 1000);
	await ctx.context.internalAdapter.createVerificationValue({ value: data.user.id, identifier, expiresAt });
	await ctx.context.internalAdapter.createVerificationValue({ value: "0", identifier: `2fa-attempts-${identifier}`, expiresAt });
	await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
	if (ctx.path === "/sign-in/social") return ctx.json({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
	// The OAuth callback redirects to the callbackURL; send the code step there afterwards.
	const returned = ctx.context.returned;
	const location = isAPIError(returned) ? new Headers(returned.headers).get("location") : null;
	let next = "/dashboard";
	if (location) {
		const url = new URL(location, ctx.context.baseURL);
		if (url.origin === new URL(ctx.context.baseURL).origin) next = safeAuthRedirect(`${url.pathname}${url.search}${url.hash}`);
	}
	throw ctx.redirect(`/login?twoFactor=1&next=${encodeURIComponent(next)}`);
}

export const DEFAULT_DAILY_CAP = Number(process.env.DEFAULT_DAILY_CAP || 2000);

export const auth = betterAuth({
	appName: "Email Verifier",
	...googleAuthOptions(),
	onAPIError: { errorURL: "/login" },
	advanced: { ipAddress: authIpOptions() },
	database: drizzleAdapter(db, { provider: "pg", schema }),
	emailAndPassword: {
		enabled: true,
		requireEmailVerification: true,
		minPasswordLength: 8,
		revokeSessionsOnPasswordReset: true,
		sendResetPassword: async ({ user, url }) => {
			await sendActionEmail({
				to: user.email,
				subject: "Reset your password",
				intro: "Someone asked to reset the password for your Email Verifier account. The link works for one hour.",
				button: "Choose a new password",
				url,
			});
		},
		onPasswordReset: async ({ user }) => {
			await logActivity(user.id, "password_reset");
		},
	},
	emailVerification: {
		sendOnSignUp: true,
		sendOnSignIn: true,
		autoSignInAfterVerification: true,
		sendVerificationEmail: async ({ user, url }) => {
			await sendActionEmail({
				to: user.email,
				subject: "Confirm your email address",
				intro: `Hi ${user.name || "there"}, confirm your email to start using Email Verifier. The link works for one hour.`,
				button: "Confirm email",
				url,
			});
		},
		afterEmailVerification: async (user) => {
			await logActivity(user.id, "email_verified");
		},
	},
	user: {
		additionalFields: {
			dailyCap: { type: "number", required: false, defaultValue: DEFAULT_DAILY_CAP, input: false },
		},
	},
	databaseHooks: {
		user: {
			create: {
				before: async (user) => ({
					data: { ...user, role: adminEmails.has(user.email.toLowerCase()) ? "admin" : "user" },
				}),
				after: async (user) => {
					await logActivity(user.id, "signup");
				},
			},
		},
		session: {
			create: {
				after: async (session, ctx) => {
					// Sessions created for an already signed-in user are rotations
					// (password change, 2FA changes), not logins.
					if (ctx?.context.session) return;
					// With 2FA on, the password step's session is replaced by a code
					// challenge; the login is logged when the code is accepted.
					if (ctx && (ctx.path === "/sign-in/email" || SOCIAL_SIGN_IN_PATHS.has(ctx.path))) {
						const user = await ctx.context.internalAdapter.findUserById(session.userId) as { twoFactorEnabled?: boolean | null } | null;
						if (user?.twoFactorEnabled) return;
					}
					await logActivity(session.userId, "login");
				},
			},
		},
	},
	hooks: {
		after: createAuthMiddleware(async (ctx) => {
			if (SOCIAL_SIGN_IN_PATHS.has(ctx.path)) return challengeSocialSignIn(ctx);
			const event = TWO_FACTOR_EVENTS[ctx.path];
			const user = ctx.context.session?.user;
			if (!event || !user || isAPIError(ctx.context.returned)) return;
			// verify-totp also runs at sign-in (no session) and is only an
			// enablement when 2FA was off before this request.
			if (ctx.path === "/two-factor/verify-totp" && user.twoFactorEnabled) return;
			await logActivity(user.id, event);
		}),
	},
	plugins: [
		protectedAdminPlugin(),
		twoFactor({ issuer: "Email Verifier" }),
		nextCookies(),
	],
});

export type Session = typeof auth.$Infer.Session;
