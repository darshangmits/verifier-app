import { AppSidebar } from "@/components/app/app-sidebar";
import { Breadcrumbs } from "@/components/app/breadcrumbs";
import { UsagePill } from "@/components/app/usage-pill";
import { UserMenu } from "@/components/app/user-menu";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isAdmin } from "@/lib/roles";

export function AppShell({
	user,
	children,
}: {
	user: { name: string; email: string; role?: string | null };
	children: React.ReactNode;
}) {
	return (
		<TooltipProvider>
			<SidebarProvider>
				<AppSidebar isAdmin={isAdmin(user.role)} />
				<SidebarInset className="min-w-0">
					<header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur">
						<SidebarTrigger className="-ml-1" />
						<Separator orientation="vertical" className="mx-1 h-5" />
						<Breadcrumbs />
						<div className="ml-auto flex shrink-0 items-center gap-4">
							<UsagePill />
							<UserMenu name={user.name} email={user.email} />
						</div>
					</header>
					<main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">{children}</main>
				</SidebarInset>
			</SidebarProvider>
		</TooltipProvider>
	);
}

export { PageHeader } from "@/components/app/page-header";
