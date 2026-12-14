import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { task } from "@/db/app-schema";
import { apiUser, jsonError } from "@/lib/api";
import { isAdmin } from "@/lib/roles";

/** Full engine answer for one address (shown when a table row is expanded). */
export async function GET(req: Request, ctx: RouteContext<"/api/tasks/[id]">) {
	const user = await apiUser(req);
	if (user instanceof NextResponse) return user;
	const id = Number((await ctx.params).id);
	if (!Number.isSafeInteger(id)) return jsonError("Not found.", 404);
	const [t] = await db.select().from(task).where(eq(task.id, id));
	if (!t || (t.userId !== user.id && !isAdmin(user.role))) return jsonError("Not found.", 404);
	return NextResponse.json({ result: t.result });
}
