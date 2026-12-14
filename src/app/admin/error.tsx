"use client";

import { RouteError } from "@/components/app/route-error";

export default function AdminError(props: { error: Error & { digest?: string }; retry: () => void }) {
	return <RouteError {...props} home="/admin" homeLabel="Back to platform" />;
}
