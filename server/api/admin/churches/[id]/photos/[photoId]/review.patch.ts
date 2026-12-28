import { getRouterParam } from "h3";
import { getChurchById, updateChurch } from "../../../../../../repositories/churches";
import type { ManagedChurch } from "../../../../../../repositories/churches";
import { toChurchAdminView } from "../../../../../../utils/church-management";
import { requireAdmin } from "../../../../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id") ?? "";
	const photoId = getRouterParam(event, "photoId") ?? "";
	if (!/^[\w-]{1,128}$/.test(id) || !/^[0-9a-f-]{36}$/.test(photoId)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church photo." });
	}
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => !["version", "reviewStatus"].includes(key)) ||
		!Number.isInteger(body.version) || Number(body.version) < 1 ||
		!["approved", "rejected"].includes(body.reviewStatus)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo review." });
	}
	const church = await getChurchById(id, event) as ManagedChurch | undefined;
	if (!church || church.management?.status !== "draft") {
		throw createError({ statusCode: 404, statusMessage: "Draft church not found." });
	}
	if (church.management.version !== body.version) {
		throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
	}
	const photo = church.management.photos.find((item) => item.id === photoId);
	if (!photo || !photo.imageUrl || !photo.licenseUrl || photo.reviewStatus === undefined) {
		throw createError({ statusCode: 404, statusMessage: "Imported photo not found." });
	}
	const nextChurch: ManagedChurch = {
		...church,
		management: {
			...church.management,
			photos: church.management.photos.map((item) => item.id === photoId
				? { ...item, reviewStatus: body.reviewStatus as "approved" | "rejected" }
				: item),
			version: church.management.version + 1,
		},
	};
	const duplicates = await updateChurch(nextChurch, church.management.version, event);
	return toChurchAdminView(nextChurch, duplicates.flags, duplicates.status);
});
