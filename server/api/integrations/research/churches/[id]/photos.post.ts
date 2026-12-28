import { getRouterParam } from "h3";
import { createResearchPhotoImport } from "../../../../../utils/research-media-import";
import { readBoundedJsonBody, runResearchRequest } from "../../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	const id = getRouterParam(event, "id") ?? "";
	return runResearchRequest(event, {
		action: "import-church-photo",
		scope: "media:import",
		target: id,
	}, async (principal, audit) => {
		const body = await readBoundedJsonBody(event, 16 * 1024);
		return createResearchPhotoImport(id, body, principal, audit, event);
	});
});
