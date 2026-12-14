import { AppShell } from "@/components/app/app-shell";
import { requireAdmin } from "@/lib/session";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
	const user = await requireAdmin();
	return <AppShell user={user}>{children}</AppShell>;
}
