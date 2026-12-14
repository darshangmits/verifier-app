import { admin } from "better-auth/plugins/admin";
import { defaultAc, userAc } from "better-auth/plugins/admin/access";

/** Account mutations use our transactional, target-aware admin service instead. */
export function protectedAdminPlugin() {
	const readAccess = defaultAc.newRole({ user: ["list", "get"], session: [] });
	const plugin = admin({
		adminRoles: ["admin", "super_admin"],
		roles: { user: userAc, admin: readAccess, super_admin: readAccess },
	});
	return {
		...plugin,
		// No alternate role/delete/password/ban/session/impersonation endpoints.
		// Listing sessions would expose session tokens for protected accounts.
		endpoints: {
			listUsers: plugin.endpoints.listUsers,
			getUser: plugin.endpoints.getUser,
			userHasPermission: plugin.endpoints.userHasPermission,
		},
	};
}
