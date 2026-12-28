import { getQuery } from "h3";
import { listResearchChurchesPage } from "../../../../repositories/research-integrations";
import { runResearchRequest } from "../../../../utils/research-integration";
import {
	filterResearchSearchPage,
	researchSearchParameters,
	toResearchChurchView,
} from "../../../../utils/research-catalog";

export default defineEventHandler(async (event) => {
	return runResearchRequest(event, {
		action: "search-churches",
		scope: "churches:read",
	}, async (_principal, _audit) => {
		const params = researchSearchParameters(getQuery(event));
		const page = await listResearchChurchesPage(params.limit, params.cursor, event);
		const filtered = filterResearchSearchPage(page.items, params.search);
		return {
			result: {
				items: filtered.map(toResearchChurchView),
				nextCursor: page.nextCursor,
			},
		};
	});
});
