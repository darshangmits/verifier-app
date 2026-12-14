export type AppRole = "user" | "admin" | "super_admin";

export function isAdmin(role: string | null | undefined) {
	return role === "admin" || role === "super_admin";
}

export function roleLabel(role: string | null | undefined) {
	return role === "super_admin" ? "Super Admin" : role === "admin" ? "Admin" : "User";
}

export function canManageAccount(actorRole: string | null | undefined, targetRole: string | null | undefined) {
	return actorRole === "super_admin" || (actorRole === "admin" && (targetRole === "user" || targetRole == null));
}

export function isAppRole(role: unknown): role is AppRole {
	return role === "user" || role === "admin" || role === "super_admin";
}
