import type { Metadata } from "next";
import { PageHeader } from "@/components/app/app-shell";
import { GoogleNotice } from "@/components/app/google-notice";
import { googleSheetsClient } from "@/lib/google-sheets";
import { requireUser } from "@/lib/session";
import { BulkForm } from "./bulk-form";

export const metadata: Metadata = { title: "Bulk check" };

export default async function BulkPage({ searchParams }: PageProps<"/dashboard/bulk">) {
	const user = await requireUser();
	const [google, { google: notice }] = await Promise.all([googleSheetsClient(user.id), searchParams]);
	return (
		<>
			<PageHeader
				title="Bulk check"
				description="Upload a CSV, import a Google Sheet or paste a list. It runs on our server, so you can close this page and come back to the results."
			/>
			<GoogleNotice notice={typeof notice === "string" ? notice : undefined} />
			<BulkForm google={google} />
		</>
	);
}
