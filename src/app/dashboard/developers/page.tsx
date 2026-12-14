import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageHeader } from "@/components/app/app-shell";
import { listApiKeys } from "@/lib/api-keys";
import { requireUser } from "@/lib/session";
import { getWebhook } from "@/lib/webhooks";
import { ApiDocs } from "./api-docs";
import { KeysCard } from "./keys-card";
import { WebhookCard } from "./webhook-card";

export const metadata: Metadata = { title: "Developers" };

/** This site's own address, for the examples. */
async function siteUrl() {
	const configured = process.env.BETTER_AUTH_URL?.trim().replace(/\/$/, "");
	if (configured) return configured;
	const h = await headers();
	return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? "localhost:3000"}`;
}

export default async function DevelopersPage() {
	const user = await requireUser();
	const [keys, hook, base] = await Promise.all([listApiKeys(user.id), getWebhook(user.id), siteUrl()]);
	return (
		<>
			<PageHeader title="Developers" description="Check addresses from your own app or scripts, and get told when a list finishes." />
			<div className="grid gap-4">
				<KeysCard initial={keys.map((k) => ({ ...k, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null }))} />
				<WebhookCard
					initial={hook && {
						url: hook.url,
						secret: hook.secret,
						lastAttemptAt: hook.lastAttemptAt?.toISOString() ?? null,
						lastStatus: hook.lastStatus,
						lastError: hook.lastError,
					}}
				/>
				<ApiDocs base={base} cap={user.dailyCap ?? 0} />
			</div>
		</>
	);
}
