import { getChurchById, listChurches } from "../../../repositories/churches";
import { toChurchAdminDetailView } from "../../../utils/church-management";
import { requireAdmin } from "../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id");
	if (!id || id.length > 128 || /[^\w-]/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church ID." });
	}
	const church = await getChurchById(id, event);
	if (!church) throw createError({ statusCode: 404, statusMessage: "Church not found." });
	return toChurchAdminDetailView(church, () => listChurches(event));
});
