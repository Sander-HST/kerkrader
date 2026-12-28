import { randomUUID } from "node:crypto";
import { getRequestHeader, getRouterParam, getQuery } from "h3";
import type { H3Event } from "h3";
import type { Church, ChurchManagementRecord, ManagedChurch } from "../../../../../repositories/churches";
import { getChurchById, updateChurch } from "../../../../../repositories/churches";
import { removeUncommittedChurchPhotoObjects, storeChurchPhoto } from "../../../../../utils/church-media-storage";
import { MAX_CHURCH_PHOTO_UPLOAD_BYTES, processChurchPhoto } from "../../../../../utils/church-photo-processing";
import { toChurchAdminView } from "../../../../../utils/church-management";
import { requireAdmin } from "../../../../../utils/admin-auth";

const METADATA_LIMITS = {
	source: 300,
	creator: 200,
	license: 200,
	attribution: 300,
	description: 300,
} as const;

function requestText(value: unknown, field: string, maximum: number): string {
	if (typeof value !== "string") {
		throw createError({ statusCode: 400, statusMessage: `Invalid photo ${field}.` });
	}
	const result = value.trim();
	const hasControlCharacters = [...result].some((character) => {
		const code = character.charCodeAt(0);
		return (code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31);
	});
	if (!result || result.length > maximum || hasControlCharacters) {
		throw createError({ statusCode: 400, statusMessage: `Invalid photo ${field}.` });
	}
	return result;
}

async function readBoundedImage(event: H3Event): Promise<Buffer> {
	const lengthHeader = getRequestHeader(event, "content-length");
	if (lengthHeader !== undefined) {
		if (!/^\d+$/.test(lengthHeader)) {
			throw createError({ statusCode: 400, statusMessage: "Invalid upload size." });
		}
		if (Number(lengthHeader) > MAX_CHURCH_PHOTO_UPLOAD_BYTES) {
			throw createError({ statusCode: 413, statusMessage: "De foto is groter dan 3 MiB." });
		}
	}
	const chunks: Buffer[] = [];
	let length = 0;
	for await (const chunk of event.node.req) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		length += buffer.length;
		if (length > MAX_CHURCH_PHOTO_UPLOAD_BYTES) {
			throw createError({ statusCode: 413, statusMessage: "De foto is groter dan 3 MiB." });
		}
		chunks.push(buffer);
	}
	if (length === 0 || (lengthHeader !== undefined && Number(lengthHeader) !== length)) {
		throw createError({ statusCode: 400, statusMessage: "De upload is leeg of onvolledig." });
	}
	return Buffer.concat(chunks, length);
}

function managementFor(church: Church): ChurchManagementRecord {
	const view = toChurchAdminView(church);
	return (church as ManagedChurch).management ?? {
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
	};
}

function readPhotoMetadata(header: string | undefined) {
	if (!header || header.length > 8192 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(header)) {
		throw createError({ statusCode: 400, statusMessage: "Photo metadata is required." });
	}
	const bytes = Buffer.from(header, "base64");
	if (bytes.toString("base64") !== header) {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo metadata." });
	}
	let value: unknown;
	try {
		value = JSON.parse(bytes.toString("utf8"));
	} catch {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo metadata." });
	}
	if (!value || typeof value !== "object" || Array.isArray(value) ||
		Object.keys(value).length !== Object.keys(METADATA_LIMITS).length ||
		Object.keys(value).some((field) => !(field in METADATA_LIMITS))) {
		throw createError({ statusCode: 400, statusMessage: "Invalid photo metadata." });
	}
	return Object.fromEntries(
		Object.entries(METADATA_LIMITS).map(([field, maximum]) => [
			field,
			requestText((value as Record<string, unknown>)[field], field, maximum),
		]),
	) as Record<keyof typeof METADATA_LIMITS, string>;
}

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const id = getRouterParam(event, "id");
	if (!id || id.length > 128 || /[^\w-]/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church ID." });
	}
	const church = await getChurchById(id, event);
	if (!church) throw createError({ statusCode: 404, statusMessage: "Church not found." });
	const query = getQuery(event);
	const version = typeof query.version === "string" ? Number(query.version) : Number.NaN;
	const view = toChurchAdminView(church);
	if (!Number.isInteger(version) || version !== view.version) {
		throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
	}
	const photoMetadata = readPhotoMetadata(getRequestHeader(event, "x-photo-metadata"));
	const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
	const input = await readBoundedImage(event);
	const processed = await processChurchPhoto(input, contentType);
	const photoId = randomUUID();
	const assets = await storeChurchPhoto(
		event,
		photoId,
		processed.original,
		processed.thumbnail,
	);
	const management = managementFor(church);
	const photo = { id: photoId, ...assets, ...photoMetadata };
	const photos = [...management.photos, photo];
	const nextManagement: ChurchManagementRecord = {
		...management,
		photos,
		primaryPhotoId: management.primaryPhotoId ?? photoId,
		version: version + 1,
		legacy: false,
	};
	const nextChurch: ManagedChurch = {
		...church,
		mediaKey: photos.find((item) => item.id === nextManagement.primaryPhotoId)!.thumbnailKey,
		management: nextManagement,
	};
	try {
		const duplicateResult = await updateChurch(nextChurch, version, event);
		return toChurchAdminView(nextChurch, duplicateResult.flags, duplicateResult.status);
	} catch (error) {
		await removeUncommittedChurchPhotoObjects(event, [assets.originalKey, assets.thumbnailKey]);
		throw error;
	}
});
