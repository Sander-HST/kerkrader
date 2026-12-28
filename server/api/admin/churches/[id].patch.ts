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
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => !["status", "version"].includes(key)) ||
		body.status !== "archived") {
		throw createError({ statusCode: 400, statusMessage: "Only archival is supported." });
	}
	const view = toChurchAdminView(existing);
	const input = parseChurchInput({
		name: view.name,
		place: view.place,
		country: view.country,
		address: view.address,
		coordinates: view.coordinates,
		clue: view.clue,
		historicalDescription: view.historicalDescription,
		difficulty: view.difficulty,
		tags: view.tags,
		status: "archived",
		version: body.version,
	}, existing);
	const church = buildManagedChurch(input, existing);
	const duplicateResult = await updateChurch(church, input.version!, event);
	return toChurchAdminView(church, duplicateResult.flags, duplicateResult.status);
});
