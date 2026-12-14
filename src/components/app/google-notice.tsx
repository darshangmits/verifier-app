"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { GOOGLE_NOTICES } from "@/lib/google-oauth";

/** Shows the result of connecting Google once, then drops `?google=` from the address. */
export function GoogleNotice({ notice }: { notice?: string }) {
	const router = useRouter();
	const pathname = usePathname();
	useEffect(() => {
		const n = notice ? GOOGLE_NOTICES[notice] : undefined;
		if (!n) return;
		if (n.ok) toast.success(n.text);
		else toast.error(n.text);
		router.replace(pathname, { scroll: false });
	}, [notice, pathname, router]);
	return null;
}
