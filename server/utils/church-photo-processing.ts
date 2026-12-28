import { createError } from "h3";
import sharp, { type Metadata } from "sharp";

export const MAX_CHURCH_PHOTO_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_IMAGE_DIMENSION = 10_000;
const MAX_ORIGINAL_WEBP_BYTES = 4 * 1024 * 1024;
const MAX_THUMBNAIL_WEBP_BYTES = 768 * 1024;
const MAX_IMAGE_PROCESSING_SECONDS = 2;

const MIME_FORMATS: Record<string, string> = {
	"image/jpeg": "jpeg",
	"image/png": "png",
	"image/webp": "webp",
};

export async function processChurchPhoto(input: Buffer, contentType: string | undefined) {
	const expectedFormat = contentType ? MIME_FORMATS[contentType.toLowerCase()] : undefined;
	if (!expectedFormat) {
		throw createError({ statusCode: 415, statusMessage: "Upload een JPEG-, PNG- of WebP-afbeelding." });
	}
	let metadata: Metadata;
	try {
		metadata = await sharp(input, {
			failOn: "error",
			limitInputPixels: MAX_IMAGE_PIXELS,
			sequentialRead: true,
		}).timeout({ seconds: MAX_IMAGE_PROCESSING_SECONDS }).metadata();
	} catch {
		throw createError({ statusCode: 400, statusMessage: "De afbeelding kan niet worden gelezen." });
	}
	if (
		metadata.format !== expectedFormat ||
		!metadata.width ||
		!metadata.height ||
		metadata.width > MAX_IMAGE_DIMENSION ||
		metadata.height > MAX_IMAGE_DIMENSION ||
		metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
		(metadata.pages ?? 1) !== 1
	) {
		throw createError({ statusCode: 400, statusMessage: "Ongeldige afbeeldingsindeling of afmetingen." });
	}

	try {
		const original = await sharp(input, {
			failOn: "error",
			limitInputPixels: MAX_IMAGE_PIXELS,
			sequentialRead: true,
		})
			.timeout({ seconds: MAX_IMAGE_PROCESSING_SECONDS })
			.rotate()
			.webp({ quality: 86, effort: 4 })
			.toBuffer();
		const thumbnail = await sharp(input, {
			failOn: "error",
			limitInputPixels: MAX_IMAGE_PIXELS,
			sequentialRead: true,
		})
			.timeout({ seconds: MAX_IMAGE_PROCESSING_SECONDS })
			.rotate()
			.resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
			.webp({ quality: 78, effort: 4 })
			.toBuffer();
		if (original.length > MAX_ORIGINAL_WEBP_BYTES || thumbnail.length > MAX_THUMBNAIL_WEBP_BYTES) {
			throw createError({ statusCode: 413, statusMessage: "De verwerkte afbeelding is te groot." });
		}
		return { original, thumbnail };
	} catch (error) {
		if (error && typeof error === "object" && "statusCode" in error) throw error;
		throw createError({ statusCode: 400, statusMessage: "De afbeelding kan niet veilig worden verwerkt." });
	}
}
