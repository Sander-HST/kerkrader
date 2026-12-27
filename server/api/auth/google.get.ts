import { sendRedirect } from "h3";
import { beginGoogleSignIn } from "../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	setHeader(event, "Cache-Control", "no-store");
	return sendRedirect(event, (await beginGoogleSignIn(event)).href);
});
