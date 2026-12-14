import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findJob } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { JobView } from "./job-view";

export const metadata: Metadata = { title: "Results" };

export default async function JobPage({ params }: PageProps<"/dashboard/jobs/[id]">) {
	const user = await requireUser();
	const j = await findJob((await params).id, user);
	if (!j) notFound();
	return <JobView jobId={j.id} name={j.name} kind={j.kind} columns={j.columns} createdAt={j.createdAt.toISOString()} />;
}
