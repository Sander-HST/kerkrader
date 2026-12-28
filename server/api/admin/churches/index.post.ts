import { setResponseStatus } from "h3";
import { createChurch } from "../../../repositories/churches";
import { buildManagedChurch, parseChurchInput, toChurchAdminView } from "../../../utils/church-management";
import { requireAdmin } from "../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const input = parseChurchInput(await readBody(event));
	const church = buildManagedChurch(input);
	const duplicateResult = await createChurch(church, event);
	setResponseStatus(event, 201);
	return toChurchAdminView(church, duplicateResult.flags, duplicateResult.status);
});
