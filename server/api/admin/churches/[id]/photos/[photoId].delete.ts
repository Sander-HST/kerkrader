import { getRouterParam } from "h3";
import type { ChurchManagementRecord, ManagedChurch } from "../../../../../repositories/churches";
import { getChurchById, updateChurch } from "../../../../../repositories/churches";
import { toChurchAdminView } from "../../../../../utils/church-management";
import { requireAdmin } from "../../../../../utils/admin-auth";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id");
	const photoId = getRouterParam(event, "photoId");
	if (!id || id.length > 128 || /[^\w-]/.test(id) ||
		!photoId || !/^[0-9a-f-]{36}$/.test(photoId)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church or photo ID." });
	}
	const church = await getChurchById(id, event);
	if (!church) throw createError({ statusCode: 404, statusMessage: "Church not found." });
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => key !== "version")) {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo removal request." });
	}
	const view = toChurchAdminView(church);
	if (!Number.isInteger(body.version) || body.version !== view.version) {
		throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
	}
	const management = (church as ManagedChurch).management;
	if (!management || !management.photos.some((photo) => photo.id === photoId)) {
		throw createError({ statusCode: 404, statusMessage: "Photo not found." });
	}
	const photos = management.photos.filter((photo) => photo.id !== photoId);
	const primaryPhotoId = management.primaryPhotoId === photoId
		? photos[0]?.id ?? null
		: management.primaryPhotoId;
	const archiveAsDraft = photos.length === 0 && !management.legacy &&
		management.status === "available";
	const nextManagement: ChurchManagementRecord = {
		...management,
		photos,
		primaryPhotoId,
		version: view.version + 1,
		...(archiveAsDraft ? { status: "draft" as const } : {}),
	};
	const primary = photos.find((photo) => photo.id === primaryPhotoId);
	const nextChurch: ManagedChurch = {
		...church,
		...(primary ? { mediaKey: primary.thumbnailKey } : {}),
		...(archiveAsDraft ? { enabled: false } : {}),
		management: nextManagement,
	};
	const duplicateResult = await updateChurch(nextChurch, view.version, event);
	return toChurchAdminView(nextChurch, duplicateResult.flags, duplicateResult.status);
});
