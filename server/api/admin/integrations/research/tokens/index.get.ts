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
			name: typeof item.name === "string" ? item.name : "",
			scopes: Array.isArray(item.scopes)
				? item.scopes.filter((scope): scope is string => typeof scope === "string")
				: [],
			createdAt: typeof item.createdAt === "string" ? item.createdAt : null,
			expiresAt: typeof item.expiresAt === "number"
				? new Date(item.expiresAt * 1000).toISOString()
				: null,
			revokedAt: typeof item.revokedAt === "string" ? item.revokedAt : null,
		})),
		nextCursor: page.nextCursor,
	};
});
