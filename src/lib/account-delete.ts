import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/auth-schema";
import { job, task } from "@/db/app-schema";
import { logActivity } from "@/lib/activity";
import { AdminError, lockAdministration } from "@/lib/admin-store";

export class AccountDeleteError extends Error {
	constructor(message: string, readonly status = 409) { super(message); }
}

const RUNNING = "Some of your checks are in progress right now. Stop your running lists (or wait a minute for them to finish), then try again.";

/** Why this account can't delete itself right now, or null. Checked again inside the deletion. */
export async function deleteBlocker(userId: string): Promise<string | null> {
	const [me] = await db.select({ role: user.role }).from(user).where(eq(user.id, userId));
	if (!me) return "Account not found.";
	if (me.role === "super_admin") return "A Super Admin can't delete their own account. Ask another Super Admin to change your role first.";
	const running = await db.select({ id: task.id }).from(task).where(sql`${task.userId} = ${userId} AND ${task.status} = 'running'`).limit(1);
	return running.length ? RUNNING : null;
}

/**
 * Deletes the signed-in person's own account and, through the foreign keys,
 * everything in it: lists, results, API keys, webhooks, sessions, usage.
 * Same locking as the admin deletion, so the dispatcher can't claim a task
 * while the account's work is being removed.
 */
export async function deleteOwnAccount(userId: string) {
	try {
		const role = await db.transaction(async (tx) => {
			await lockAdministration(tx);
			const [me] = await tx.select({ role: user.role }).from(user).where(eq(user.id, userId));
			if (!me) throw new AccountDeleteError("Account not found.", 404);
			if (me.role === "super_admin") throw new AccountDeleteError("A Super Admin can't delete their own account. Ask another Super Admin to change your role first.", 403);
			await tx.select({ id: job.id }).from(job).where(eq(job.userId, userId)).orderBy(job.id).for("update");
			const running = await tx.select({ id: task.id }).from(task).where(sql`${task.userId} = ${userId} AND ${task.status} = 'running'`).limit(1);
			if (running.length) throw new AccountDeleteError(RUNNING);
			await tx.delete(user).where(eq(user.id, userId));
			return me.role;
		});
		// The person is gone, so the entry isn't tied to them; it records only that an account was deleted.
		await logActivity(null, "account_deleted", { role });
	} catch (error) {
		if (error instanceof AdminError) throw new AccountDeleteError(error.message, error.status);
		const cause = (error as { cause?: { constraint?: string } }).cause ?? error as { constraint?: string };
		if (cause.constraint === "admin_guard_active_required") throw new AccountDeleteError("At least one active, verified Super Admin must remain.");
		throw error;
	}
}
