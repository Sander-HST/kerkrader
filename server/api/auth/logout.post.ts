import { setHeader } from "h3";
import { getAdminSession, requireAdmin } from "../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	await requireAdmin(event);
	const session = await getAdminSession(event);
	await session.clear();
	return { loggedOut: true };
});
