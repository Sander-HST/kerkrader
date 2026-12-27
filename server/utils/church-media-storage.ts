import {
	DeleteObjectCommand,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import { createError } from "h3";
import type { H3Event } from "h3";

const config = useRuntimeConfig();
const local = String(config.mediaUseLocal).toLowerCase() === "true";
if (import.meta.dev && !local) {
	throw new Error("NUXT_MEDIA_USE_LOCAL=true is required in development to prevent AWS media access.");
}
if (local) {
	if (!config.mediaEndpoint || !config.mediaAccessKey || !config.mediaSecretKey) {
		throw new Error("Local MinIO media configuration is incomplete.");
	}
	const endpoint = new URL(config.mediaEndpoint);
	if (
		endpoint.protocol !== "http:" ||
		!["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname) ||
		endpoint.username || endpoint.password || endpoint.pathname !== "/" ||
		endpoint.search || endpoint.hash
	) {
		throw new Error("Local MinIO media endpoint must be loopback HTTP.");
	}
} else if (config.mediaEndpoint) {
	throw new Error("A custom S3 endpoint is only allowed in local media mode.");
}
const client = new S3Client({
	region: config.awsRegion,
	...(config.mediaEndpoint ? { endpoint: config.mediaEndpoint } : {}),
	...(local
		? {
				forcePathStyle: true,
				credentials: {
					accessKeyId: config.mediaAccessKey,
					secretAccessKey: config.mediaSecretKey,
				},
			}
		: {}),
});

function mediaBucket(event: H3Event): string {
	const bucket = useRuntimeConfig(event).mediaBucket;
	if (!bucket) {
		throw createError({ statusCode: 503, statusMessage: "Mediaopslag is niet geconfigureerd." });
	}
	return bucket;
}

export async function storeChurchPhoto(
	event: H3Event,
	prefix: string,
	original: Buffer,
	thumbnail: Buffer,
): Promise<{ originalKey: `media/churches/${string}/original.webp`; thumbnailKey: `media/churches/${string}/thumbnail.webp` }> {
	const bucket = mediaBucket(event);
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(prefix)) {
		throw createError({ statusCode: 500, statusMessage: "Invalid generated photo ID." });
	}
	const originalKey = `media/churches/${prefix}/original.webp` as const;
	const thumbnailKey = `media/churches/${prefix}/thumbnail.webp` as const;
	let originalAttempted = false;
	let thumbnailAttempted = false;
	try {
		originalAttempted = true;
		await client.send(new PutObjectCommand({
			Bucket: bucket,
			Key: originalKey,
			Body: original,
			ContentType: "image/webp",
			CacheControl: "public, max-age=31536000, immutable",
		}));
		thumbnailAttempted = true;
		await client.send(new PutObjectCommand({
			Bucket: bucket,
			Key: thumbnailKey,
			Body: thumbnail,
			ContentType: "image/webp",
			CacheControl: "public, max-age=31536000, immutable",
		}));
		return { originalKey, thumbnailKey };
	} catch {
		const cleanup = [];
		if (originalAttempted) cleanup.push(client.send(new DeleteObjectCommand({ Bucket: bucket, Key: originalKey })));
		if (thumbnailAttempted) cleanup.push(client.send(new DeleteObjectCommand({ Bucket: bucket, Key: thumbnailKey })));
		const results = await Promise.allSettled(cleanup);
		if (results.some((result) => result.status === "rejected")) {
			console.error("Unable to clean up incomplete church media upload.");
		}
		throw createError({ statusCode: 502, statusMessage: "De foto kon niet worden opgeslagen." });
	}
}

export async function removeUncommittedChurchPhotoObjects(
	event: H3Event,
	keys: string[],
): Promise<void> {
	const bucket = useRuntimeConfig(event).mediaBucket;
	if (!bucket || keys.length === 0) return;
	const results = await Promise.allSettled(keys.map((Key) =>
		client.send(new DeleteObjectCommand({ Bucket: bucket, Key })),
	));
	if (results.some((result) => result.status === "rejected")) {
		console.error("Unable to clean up uncommitted church media.");
	}
}
