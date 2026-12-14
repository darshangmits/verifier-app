"use client";

import { LogOut, Monitor, Moon, Sun, UserCog } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import { type Theme, setTheme, useTheme } from "@/lib/theme";

export function UserMenu({ name, email }: { name: string; email: string }) {
	const router = useRouter();
	const theme = useTheme();
	const initials = name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?";
	return (
		<DropdownMenu>
			<DropdownMenuTrigger className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Account menu">
				<Avatar className="size-8">
					<AvatarFallback className="text-xs">{initials}</AvatarFallback>
				</Avatar>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				<DropdownMenuGroup>
					<DropdownMenuLabel className="font-normal">
						<div className="truncate text-sm font-medium text-foreground">{name}</div>
						<div className="truncate text-xs text-muted-foreground">{email}</div>
					</DropdownMenuLabel>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					<DropdownMenuLabel className="text-xs text-muted-foreground">Appearance</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
						<DropdownMenuRadioItem value="light"><Sun /> Light</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="dark"><Moon /> Dark</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="system"><Monitor /> Same as device</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem render={<Link href="/dashboard/account" />}>
					<UserCog /> Account settings
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={async () => {
						await authClient.signOut();
						router.push("/login");
						router.refresh();
					}}
				>
					<LogOut /> Log out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
