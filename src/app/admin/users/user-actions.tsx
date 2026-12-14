"use client";

import { MoreHorizontal } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { deleteAccount, resetTwoFactor, setDailyCap, setRole, setSuspended } from "../actions";
import { canManageAccount, roleLabel, type AppRole } from "@/lib/roles";

export function UserActions({ id, cap, banned, role, twoFactor, isSelf, actorRole }: { id: string; cap: number; banned: boolean; role: string; twoFactor: boolean; isSelf: boolean; actorRole: string }) {
	const [value, setValue] = useState(String(cap));
	const [pending, start] = useTransition();
	const [confirmSuspend, setConfirmSuspend] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [confirmReset, setConfirmReset] = useState(false);
	const [confirmRole, setConfirmRole] = useState<AppRole | null>(null);
	const canManage = canManageAccount(actorRole, role);

	const run = (fn: () => Promise<{ error?: string; ok?: boolean }>, success: string) =>
		start(async () => {
			const r = await fn();
			if (r.error) toast.error(r.error);
			else toast.success(success);
		});

	if (!canManage) return <span className="block text-right text-xs text-muted-foreground">{cap.toLocaleString()} · {roleLabel(role)} · Protected</span>;
	return (
		<div className="flex items-center justify-end gap-2">
			<form
				className="flex items-center gap-1"
				onSubmit={(e) => { e.preventDefault(); run(() => setDailyCap(id, Number(value)), "Daily cap saved."); }}
			>
				<Input value={value} onChange={(e) => setValue(e.target.value)} inputMode="numeric" className="h-8 w-24 text-right tabular-nums" aria-label="Daily cap" />
				{value !== String(cap) && <Button type="submit" size="sm" disabled={pending}>Save</Button>}
			</form>
			{!isSelf && (
				<DropdownMenu>
					<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions" />}>
						<MoreHorizontal />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						{banned ? (
							<DropdownMenuItem onClick={() => run(() => setSuspended(id, false), "Account reactivated.")}>Reactivate account</DropdownMenuItem>
						) : (
							<DropdownMenuItem variant="destructive" onClick={() => setConfirmSuspend(true)}>Suspend account</DropdownMenuItem>
						)}
						{actorRole === "super_admin" && (["user", "admin", "super_admin"] as const).filter(next => next !== role).map(next => (
							<DropdownMenuItem key={next} onClick={() => setConfirmRole(next)}>Make {roleLabel(next)}</DropdownMenuItem>
						))}
						{twoFactor && <DropdownMenuItem onClick={() => setConfirmReset(true)}>Reset two-factor</DropdownMenuItem>}
						<DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>Delete account</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			)}
			<ConfirmDialog
				open={confirmRole !== null} onOpenChange={open => !open && setConfirmRole(null)}
				title={`Change role to ${roleLabel(confirmRole)}?`}
				description="This changes the account's permissions and signs it out everywhere. Super Admins can manage all accounts."
				confirmLabel="Change role" pending={pending}
				onConfirm={() => { if (confirmRole) run(() => setRole(id, confirmRole), "Role changed."); setConfirmRole(null); }}
			/>
			<ConfirmDialog
				open={confirmReset} onOpenChange={setConfirmReset} title="Reset two-factor authentication?"
				description="Only do this after confirming who is asking. Logging in will need just the password, and the account is logged out everywhere. They can set up two-factor again from their Account page."
				confirmLabel="Reset two-factor" destructive pending={pending}
				onConfirm={() => { setConfirmReset(false); run(() => resetTwoFactor(id), "Two-factor authentication reset."); }}
			/>
			<ConfirmDialog
				open={confirmDelete} onOpenChange={setConfirmDelete} title="Delete this account permanently?"
				description="The account, login sessions, verification jobs and results will be permanently deleted. This cannot be undone."
				confirmLabel="Delete account" destructive pending={pending}
				onConfirm={() => { setConfirmDelete(false); run(() => deleteAccount(id), "Account deleted."); }}
			/>
			<ConfirmDialog
				open={confirmSuspend}
				onOpenChange={setConfirmSuspend}
				title="Suspend this account?"
				description="They're logged out everywhere and can't log in or run checks until you reactivate them. Their data is kept."
				confirmLabel="Suspend"
				destructive
				pending={pending}
				onConfirm={() => { setConfirmSuspend(false); run(() => setSuspended(id, true), "Account suspended."); }}
			/>
		</div>
	);
}
