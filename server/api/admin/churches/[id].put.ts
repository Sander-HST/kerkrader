import { getChurchById, updateChurch } from "../../../repositories/churches";
import { buildManagedChurch, parseChurchInput, toChurchAdminView } from "../../../utils/church-management";
import { requireAdmin } from "../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id");
	if (!id || id.length > 128 || /[^\w-]/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church ID." });
	}
	const existing = await getChurchById(id, event);
	if (!existing) throw createError({ statusCode: 404, statusMessage: "Church not found." });
	const input = parseChurchInput(await readBody(event), existing);
	const church = buildManagedChurch(input, existing);
	const duplicateResult = await updateChurch(church, input.version!, event);
	return toChurchAdminView(church, duplicateResult.flags, duplicateResult.status);
});
