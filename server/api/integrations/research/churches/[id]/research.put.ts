import { getRouterParam } from "h3";
import { updateResearchMetadata } from "../../../../../utils/research-catalog";
import { readBoundedJsonBody, runResearchRequest } from "../../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	const id = getRouterParam(event, "id") ?? "";
	return runResearchRequest(event, {
		action: "attach-research-sources",
		scope: "research:write",
		target: id,
	}, async (principal, audit) => {
		const body = await readBoundedJsonBody(event);
		return updateResearchMetadata(id, body, principal, audit, event);
	});
});
