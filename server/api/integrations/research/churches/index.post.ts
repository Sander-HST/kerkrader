import { setResponseStatus } from "h3";
import { createResearchDraft } from "../../../../utils/research-catalog";
import { readBoundedJsonBody, runResearchRequest } from "../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	return runResearchRequest(event, {
		action: "create-draft-church",
		scope: "churches:create-draft",
	}, async (principal, audit) => {
		const body = await readBoundedJsonBody(event);
		const result = await createResearchDraft(body, principal, audit, event);
		setResponseStatus(event, 201);
		return result;
	});
});
