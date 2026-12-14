import { AppShell } from "@/components/app/app-shell";
import { requireUser } from "@/lib/session";

export default async function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
	const user = await requireUser();
	return <AppShell user={user}>{children}</AppShell>;
}
