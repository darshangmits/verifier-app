"use client";

import { Code2, FileSpreadsheet, History, LayoutDashboard, MailSearch, MailX, ScrollText, Shield, UserCog, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/logo";
import {
	Sidebar,
	SidebarContent,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarRail,
} from "@/components/ui/sidebar";

export const USER_NAV = [
	{ href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
	{ href: "/dashboard/verify", label: "Single check", icon: MailSearch },
	{ href: "/dashboard/bulk", label: "Bulk check", icon: FileSpreadsheet },
	{ href: "/dashboard/jobs", label: "History", icon: History },
	{ href: "/dashboard/feedback", label: "Report bounces", icon: MailX },
	{ href: "/dashboard/developers", label: "Developers", icon: Code2 },
	{ href: "/dashboard/account", label: "Account", icon: UserCog },
];

export const ADMIN_NAV = [
	{ href: "/admin", label: "Platform", icon: Shield, exact: true },
	{ href: "/admin/users", label: "Users", icon: Users },
	{ href: "/admin/activity", label: "Activity log", icon: ScrollText },
];

export function AppSidebar({ isAdmin }: { isAdmin: boolean }) {
	const pathname = usePathname();
	const active = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(href + "/"));

	const group = (label: string, items: typeof USER_NAV) => (
		<SidebarGroup>
			<SidebarGroupLabel>{label}</SidebarGroupLabel>
			<SidebarGroupContent>
				<SidebarMenu>
					{items.map((item) => (
						<SidebarMenuItem key={item.href}>
							<SidebarMenuButton isActive={active(item.href, item.exact)} tooltip={item.label} render={<Link href={item.href} />}>
								<item.icon />
								<span>{item.label}</span>
							</SidebarMenuButton>
						</SidebarMenuItem>
					))}
				</SidebarMenu>
			</SidebarGroupContent>
		</SidebarGroup>
	);

	return (
		<Sidebar collapsible="icon">
			<SidebarHeader className="h-14 justify-center px-3">
				<Logo href="/dashboard" className="group-data-[collapsible=icon]:[&>span:last-child]:hidden" />
			</SidebarHeader>
			<SidebarContent>
				{group("Verify", USER_NAV)}
				{isAdmin && group("Admin", ADMIN_NAV)}
			</SidebarContent>
			<SidebarRail />
		</Sidebar>
	);
}
