import { sendRedirect } from "h3";
import { finishGoogleSignIn, getAdminSession } from "../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	try {
		await finishGoogleSignIn(event);
		return sendRedirect(event, "/admin");
	} catch (error) {
		const status = (error as { statusCode?: number }).statusCode;
		const pageStatus = status === 403 ? "forbidden" : status === 401 ? "expired" : "error";
		await getAdminSession(event).then((session) => session.clear()).catch(() => {});
		return sendRedirect(event, `/admin/inloggen?status=${pageStatus}`);
	}
});
