import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/roles";

/** The signed-in session for this request, or null. Cached per request. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** For pages and actions that need a signed-in, active user. */
export async function requireUser() {
	const session = await getSession();
	if (!session) redirect("/login");
	if (session.user.banned) redirect("/login?suspended=1");
	if (session.session.impersonatedBy) redirect("/login");
	return session.user;
}

/** For admin pages and actions. */
export async function requireAdmin() {
	const user = await requireUser();
	if (!isAdmin(user.role)) redirect("/dashboard");
	return user;
}
