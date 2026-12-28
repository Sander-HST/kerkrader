import { getRouterParam } from "h3";
import type { ChurchManagementRecord, ManagedChurch } from "../../../../../repositories/churches";
import { getChurchById, updateChurch } from "../../../../../repositories/churches";
import { toChurchAdminView } from "../../../../../utils/church-management";
import { requireAdmin } from "../../../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id");
	if (!id || id.length > 128 || /[^\w-]/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church ID." });
	}
	const church = await getChurchById(id, event);
	if (!church) throw createError({ statusCode: 404, statusMessage: "Church not found." });
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => !["version", "photoIds", "primaryPhotoId"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo order." });
	}
	const view = toChurchAdminView(church);
	if (!Number.isInteger(body.version) || body.version !== view.version) {
		throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
	}
	const management = (church as ManagedChurch).management;
	const currentPhotos = management?.photos ?? [];
	const photoIds = body.photoIds;
	if (!Array.isArray(photoIds) ||
		photoIds.length !== currentPhotos.length ||
		photoIds.some((photoId) => typeof photoId !== "string") ||
		new Set(photoIds).size !== photoIds.length ||
		photoIds.some((photoId) => !currentPhotos.some((photo) => photo.id === photoId))) {
		throw createError({ statusCode: 400, statusMessage: "Photo order must preserve all photos." });
	}
	const photos = photoIds.map((photoId) => currentPhotos.find((photo) => photo.id === photoId)!);
	const primaryPhotoId = body.primaryPhotoId;
	if (
		(photos.length === 0 && primaryPhotoId !== null) ||
		(photos.length > 0 && (typeof primaryPhotoId !== "string" ||
			!photos.some((photo) => photo.id === primaryPhotoId)))
	) {
		throw createError({ statusCode: 400, statusMessage: "Select a primary photo." });
	}
	const nextManagement: ChurchManagementRecord = {
		...(management ?? {
			status: view.status,
			place: view.place,
			country: view.country,
			address: view.address,
			difficulty: view.difficulty,
			tags: view.tags,
			photos: [],
			primaryPhotoId: null,
			version: view.version,
			legacy: true,
			research: view.research,
		}),
		photos,
		primaryPhotoId,
		version: view.version + 1,
	};
	if (nextManagement.status === "available" && !nextManagement.legacy && photos.length === 0) {
		throw createError({ statusCode: 400, statusMessage: "Een beschikbare kerk moet een toegeschreven foto hebben." });
	}
	const primary = photos.find((photo) => photo.id === primaryPhotoId);
	const nextChurch: ManagedChurch = {
		...church,
		...(primary ? { mediaKey: primary.thumbnailKey } : {}),
		management: nextManagement,
	};
	const duplicateResult = await updateChurch(nextChurch, view.version, event);
	return toChurchAdminView(nextChurch, duplicateResult.flags, duplicateResult.status);
});
