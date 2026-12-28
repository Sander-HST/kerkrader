import { getRouterParam } from "h3";
import { updateResearchDraft } from "../../../../utils/research-catalog";
import { readBoundedJsonBody, runResearchRequest } from "../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	const id = getRouterParam(event, "id") ?? "";
	return runResearchRequest(event, {
		action: "update-draft-church",
		scope: "churches:update-draft",
		target: id,
	}, async (principal, audit) => {
		const body = await readBoundedJsonBody(event);
		return updateResearchDraft(id, body, principal, audit, event);
	});
});
