import { getRouterParam } from "h3";
import { runResearchRequest } from "../../../../utils/research-integration";
import { getResearchChurch, toResearchChurchView } from "../../../../utils/research-catalog";

export default defineEventHandler(async (event) => {
	const id = getRouterParam(event, "id") ?? "";
	return runResearchRequest(event, {
		action: "read-church",
		scope: "churches:read",
		target: id,
	}, async () => ({
		result: toResearchChurchView(await getResearchChurch(id, event)),
	}));
});
