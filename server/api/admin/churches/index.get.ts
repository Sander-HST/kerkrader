import { getQuery } from "h3";
import { getPublishedChallengeUsage } from "../../../repositories/challenges";
import { listChurches } from "../../../repositories/churches";
import { findChurchDuplicateFlags, toChurchAdminView } from "../../../utils/church-management";
import { requireAdmin } from "../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const query = getQuery(event);
	const page = Number(query.page ?? 1);
	const limit = Number(query.limit ?? 20);
	if (!Number.isInteger(page) || page < 1 || page > 100_000 ||
		!Number.isInteger(limit) || limit < 1 || limit > 100) {
		throw createError({ statusCode: 400, statusMessage: "Invalid pagination." });
	}
	const search = typeof query.search === "string" ? query.search.trim().toLocaleLowerCase() : "";
	const place = typeof query.place === "string" ? query.place.trim().toLocaleLowerCase() : "";
	const status = query.status === "" ? undefined : query.status;
	if (search.length > 120 || place.length > 120 ||
		(status !== undefined &&
			(typeof status !== "string" || !["draft", "available", "archived"].includes(status)))) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church filters." });
	}
	const records = await listChurches(event);
	const churches = records.map((church) => toChurchAdminView(church, findChurchDuplicateFlags(church, records)))
		.filter((church) =>
			(!search || [church.name, church.place, church.country, church.address, ...church.tags]
				.some((value) => value.toLocaleLowerCase().includes(search))) &&
			(!place || `${church.place} ${church.country} ${church.address}`.toLocaleLowerCase().includes(place)) &&
			(!status || church.status === status))
		.sort((a, b) => a.name.localeCompare(b.name, "nl"));
	const start = (page - 1) * limit;
	const items = churches.slice(start, start + limit);
	const usage = await getPublishedChallengeUsage(event);
	return {
		items: items.map((church) => {
			const publishedUsage = usage.get(church.id);
			return {
				...church,
				publishedChallengeCount: publishedUsage?.count ?? 0,
				lastPublishedChallengeDate: publishedUsage?.lastDate ?? null,
			};
		}),
		page,
		limit,
		total: churches.length,
	};
});
