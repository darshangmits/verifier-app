import { and, eq, isNotNull } from "drizzle-orm";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/app-shell";
import { GoogleNotice } from "@/components/app/google-notice";
import { db } from "@/db";
import { account } from "@/db/auth-schema";
import { googleSheetsClient } from "@/lib/google-sheets";
import { requireUser } from "@/lib/session";
import { deleteBlocker } from "@/lib/account-delete";
import { AccountForms } from "./account-forms";
import { DeleteAccountCard } from "./delete-account-card";
import { GoogleCard } from "./google-card";
import { TwoFactorCard } from "./two-factor-card";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage({ searchParams }: PageProps<"/dashboard/account">) {
	const user = await requireUser();
	const [google, { google: notice }, credential, blocked] = await Promise.all([
		googleSheetsClient(user.id),
		searchParams,
		db.select({ id: account.id }).from(account)
			.where(and(eq(account.userId, user.id), eq(account.providerId, "credential"), isNotNull(account.password))).limit(1),
		deleteBlocker(user.id),
	]);
	return (
		<>
			<PageHeader title="Account" description="Your profile, sign-in settings and connected apps." />
			<GoogleNotice notice={typeof notice === "string" ? notice : undefined} />
			<AccountForms name={user.name} email={user.email} cap={user.dailyCap ?? 0} createdAt={user.createdAt.toISOString()}>
				<TwoFactorCard enabled={!!user.twoFactorEnabled} hasPassword={credential.length > 0} />
				<GoogleCard google={google} />
			</AccountForms>
			{/* Last on the page: the one action that can't be undone. */}
			<div className="mt-4 max-w-2xl">
				<DeleteAccountCard email={user.email} hasPassword={credential.length > 0} blocked={blocked} />
			</div>
		</>
	);
}
