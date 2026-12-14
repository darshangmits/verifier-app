import type { Metadata } from "next";
import { PageHeader } from "@/components/app/app-shell";
import { AccuracyTable, accuracyHeadline } from "@/components/app/accuracy-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { deliveryAccuracy } from "@/lib/feedback";
import { requireUser } from "@/lib/session";
import { ReportForm } from "./report-form";

export const metadata: Metadata = { title: "Report bounces" };

export default async function FeedbackPage() {
	const user = await requireUser();
	const rows = await deliveryAccuracy(user.id);
	const headline = accuracyHeadline(rows);
	return (
		<>
			<PageHeader
				title="Report bounces"
				description="Sent to addresses you checked here? Tell us which bounced (or arrived). It shows how accurate the results are and helps improve them."
			/>
			<ReportForm />
			<Card className="mt-6">
				<CardHeader>
					<CardTitle>Your reports</CardTitle>
					<CardDescription>{headline || "Compared with the result each address got when you last checked it."}</CardDescription>
				</CardHeader>
				<CardContent><AccuracyTable rows={rows} /></CardContent>
			</Card>
		</>
	);
}
