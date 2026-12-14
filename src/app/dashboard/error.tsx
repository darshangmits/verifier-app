"use client";

import { RouteError } from "@/components/app/route-error";

export default function DashboardError(props: { error: Error & { digest?: string }; retry: () => void }) {
	return <RouteError {...props} />;
}
