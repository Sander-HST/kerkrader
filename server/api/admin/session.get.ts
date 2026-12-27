import { getAdminSession, requireAdmin } from "../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	const admin = await requireAdmin(event);
	const session = await getAdminSession(event);
	return {
		identity: {
			email: admin.identity.email,
			name: admin.identity.name,
		},
		csrfToken: admin.csrfToken,
		expiresAt: session.data.expiresAt!,
	};
});
