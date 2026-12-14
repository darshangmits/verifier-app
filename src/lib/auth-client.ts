"use client";

import { adminClient, inferAdditionalFields, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import type { auth } from "@/lib/auth";

export const authClient = createAuthClient({
	plugins: [adminClient(), twoFactorClient(), inferAdditionalFields<typeof auth>()],
});
