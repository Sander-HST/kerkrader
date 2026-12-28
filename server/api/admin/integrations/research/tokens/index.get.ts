import { getQuery, setResponseHeader } from "h3";
import { listResearchTokens } from "../../../../../repositories/research-integrations";
import { requireAdmin } from "../../../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	setResponseHeader(event, "Cache-Control", "no-store");
	await requireAdmin(event);
	const query = getQuery(event);
	if (Object.keys(query).some((key) => key !== "cursor") ||
		(query.cursor !== undefined && typeof query.cursor !== "string")) {
		throw createError({ statusCode: 400, statusMessage: "Invalid token pagination." });
	}
	const page = await listResearchTokens(event, query.cursor as string | undefined);
	return {
		items: page.items.map((item) => ({
			id: typeof item.id === "string" ? item.id.slice("token:".length) : "",
			name: item.name,
			scopes: item.scopes,
			createdAt: item.createdAt,
			expiresAt: item.expiresAt,
			revokedAt: item.revokedAt ?? null,
		})),
		nextCursor: page.nextCursor,
	};
});
