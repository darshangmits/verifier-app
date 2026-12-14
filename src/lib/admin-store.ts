import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { session, twoFactor, user } from "@/db/auth-schema";
import { activity, job, task } from "@/db/app-schema";
import { canManageAccount, isAdmin, isAppRole } from "@/lib/roles";

export type AdminTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const ADMIN_LOCK_KEY = 7_421_190_003;
export class AdminError extends Error {
	constructor(message: string, readonly status = 403) { super(message); }
}

/** Serialize role changes with all operations that depend on a target's role. */
export async function lockAdministration(tx: AdminTransaction) {
	await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY})`);
}

export async function requireManagedAccount(tx: AdminTransaction, actorId: string, targetId: string, allowSelf = false) {
	const people = await tx.select().from(user).where(inArray(user.id, [actorId, targetId]));
	const actor = people.find(person => person.id === actorId);
	const target = people.find(person => person.id === targetId);
	if (!actor || actor.banned || !actor.emailVerified) throw new AdminError("Please sign in with an active, verified account.");
	if (!target) throw new AdminError("Account not found.", 404);
	if (allowSelf && actorId === targetId) return { actor, target };
	if (!isAdmin(actor.role) || !canManageAccount(actor.role, target.role)) {
		throw new AdminError("Only a Super Admin can manage Admin and Super Admin accounts.");
	}
	return { actor, target };
}

export type AccountChange =
	| { kind: "cap"; cap: number }
	| { kind: "suspend"; suspended: boolean }
	| { kind: "role"; role: string }
	| { kind: "delete" }
	| { kind: "reset_two_factor" };

export async function manageAccount(actorId: string, targetId: string, change: AccountChange) {
	try {
		return await db.transaction(async tx => {
			await lockAdministration(tx);
			const { actor, target } = await requireManagedAccount(tx, actorId, targetId);
			const guard = await tx.execute<{ initialized: boolean }>(sql`SELECT initialized FROM admin_guard WHERE id = 1`);
			if (!guard.rows[0]?.initialized) throw new AdminError("Set up the first Super Admin on the server before managing accounts.", 409);
			let event: string;
			if (change.kind === "cap") {
				if (!Number.isInteger(change.cap) || change.cap < 0 || change.cap > 1_000_000) throw new AdminError("Enter a whole number between 0 and 1,000,000.", 400);
				await tx.update(user).set({ dailyCap: change.cap }).where(eq(user.id, targetId));
				event = "admin_set_cap";
			} else {
				if (actorId === targetId) throw new AdminError("You cannot delete, suspend or change your own role.");
				if (change.kind === "role") {
					if (actor.role !== "super_admin") throw new AdminError("Only a Super Admin can assign or remove roles.");
					if (!isAppRole(change.role)) throw new AdminError("Invalid role.", 400);
					if (change.role === "super_admin" && (!target.emailVerified || target.banned)) throw new AdminError("A Super Admin must have a verified email and an active account.", 409);
					await tx.update(user).set({ role: change.role }).where(eq(user.id, targetId));
					event = "admin_set_role";
				} else if (change.kind === "suspend") {
					if (typeof change.suspended !== "boolean") throw new AdminError("Invalid suspension status.", 400);
					await tx.update(user).set({ banned: change.suspended, banReason: change.suspended ? "Suspended by admin" : null, banExpires: null }).where(eq(user.id, targetId));
					event = change.suspended ? "admin_suspend" : "admin_unsuspend";
				} else if (change.kind === "reset_two_factor") {
					// For people who lost both their authenticator and backup codes.
					if (!target.twoFactorEnabled) throw new AdminError("Two-factor authentication is already off for this account.", 409);
					await tx.delete(twoFactor).where(eq(twoFactor.userId, targetId));
					await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, targetId));
					event = "admin_reset_two_factor";
				} else if (change.kind === "delete") {
					// Lock jobs before checking running tasks so a dispatcher claim
					// cannot race the cascading deletion of this user's work.
					await tx.select({ id: job.id }).from(job).where(eq(job.userId, targetId)).orderBy(job.id).for("update");
					const running = await tx.select({ id: task.id }).from(task)
						.where(sql`${task.userId} = ${targetId} AND ${task.status} = 'running'`).limit(1);
					if (running.length) throw new AdminError("This account has checks in progress. Suspend it, wait for those checks to finish, then delete it.", 409);
					await tx.delete(user).where(eq(user.id, targetId));
					event = "admin_delete_user";
				} else {
					throw new AdminError("Invalid account action.", 400);
				}
				// Revoke old privilege-bearing sessions on every role/access change.
				await tx.delete(session).where(eq(session.userId, targetId));
			}
			await tx.insert(activity).values({ userId: actorId, type: event, meta: { userId: targetId, previousRole: target.role, ...change } });
			return { ok: true as const };
		});
	} catch (error) {
		const cause = (error as { cause?: { constraint?: string } }).cause ?? error as { constraint?: string };
		if (cause.constraint === "admin_guard_active_required") throw new AdminError("At least one active, verified Super Admin must remain.", 409);
		throw error;
	}
}
