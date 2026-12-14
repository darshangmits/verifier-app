"use server";

import { revalidatePath } from "next/cache";
import { AdminError, manageAccount, type AccountChange } from "@/lib/admin-store";
import { requireAdmin } from "@/lib/session";

async function changeAccount(userId: string, change: AccountChange) {
	const actor = await requireAdmin();
	try {
		const result = await manageAccount(actor.id, userId, change);
		revalidatePath("/admin");
		revalidatePath("/admin/users");
		revalidatePath(`/admin/users/${userId}`);
		return result;
	} catch (error) {
		if (error instanceof AdminError) return { error: error.message };
		throw error;
	}
}

export async function setDailyCap(userId: string, cap: number) {
	return changeAccount(userId, { kind: "cap", cap });
}
export async function setSuspended(userId: string, suspended: boolean) {
	return changeAccount(userId, { kind: "suspend", suspended });
}
export async function setRole(userId: string, role: string) {
	return changeAccount(userId, { kind: "role", role });
}
export async function resetTwoFactor(userId: string) {
	return changeAccount(userId, { kind: "reset_two_factor" });
}
export async function deleteAccount(userId: string) {
	return changeAccount(userId, { kind: "delete" });
}
