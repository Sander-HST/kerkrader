import { lookup } from "node:dns/promises";
import { isIPv4 } from "node:net";
import { randomUUID } from "node:crypto";
import { request as httpsRequest, Agent } from "node:https";
import type { ClientRequest } from "node:http";
import { createError } from "h3";
import type { H3Event } from "h3";
import type { ChurchPhotoMetadata, ManagedChurch } from "../repositories/churches";
import { getChurchById } from "../repositories/churches";
import { savePendingMediaCleanup } from "../repositories/media-cleanups";
import { transactResearchChurchWrite } from "../repositories/research-integrations";
import { storeChurchPhoto } from "./church-media-storage";
import { MAX_CHURCH_PHOTO_UPLOAD_BYTES, processChurchPhoto } from "./church-photo-processing";
import {
	getIdempotentResult,
	hashResearchPayload,
	makeResearchIdempotencyRecord,
	requireIdempotencyKey,
} from "./research-integration";
import type { ResearchPrincipal } from "./research-integration";
import { toResearchChurchView } from "./research-catalog";
import type { ResearchAuditEvent } from "../repositories/research-integrations";

const MAX_REMOTE_FETCH_BYTES = MAX_CHURCH_PHOTO_UPLOAD_BYTES;
const MAX_REMOTE_FETCH_MS = 3_000;
const MAX_PARALLEL_REMOTE_FETCHES = 4;
const ALLOWED_PAGE_HOST = "commons.wikimedia.org";
const ALLOWED_IMAGE_HOST = "upload.wikimedia.org";
let activeRemoteFetches = 0;

const REUSABLE_LICENSES = [
	{ id: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
	{ id: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" },
	{ id: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
] as const;

function fail(statusCode: number, statusMessage: string): never {
	throw createError({ statusCode, statusMessage });
}

function containsControlCharacters(value: string, includeSpace = false): boolean {
	return [...value].some((character) => {
		const code = character.charCodeAt(0);
		return code <= (includeSpace ? 32 : 31) || code === 127;
	});
}

function validateHttpsUrl(value: unknown, host: string, field: string): URL {
	if (typeof value !== "string" || value.length > 2048) fail(400, `Invalid ${field}.`);
	if (!/^https:\/\//i.test(value) || containsControlCharacters(value, true) || value.includes("\\")) {
		fail(400, `Unsupported ${field}.`);
	}
	const rawPath = value.match(/^https:\/\/[^/?#]*(\/[^?#]*)?/i)?.[1] ?? "";
	if (rawPath.includes("\\") || /%(?:2f|5c)/i.test(rawPath) ||
		rawPath.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))) {
		fail(400, `Unsupported ${field}.`);
	}
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return fail(400, `Invalid ${field}.`);
	}
	if (url.protocol !== "https:" || url.hostname.toLowerCase() !== host ||
		url.username || url.password || url.port || value.includes("#")) {
		fail(400, `Unsupported ${field}.`);
	}
	return url;
}

function canonicalPageUrl(value: unknown): { url: string; title: string } {
	const page = validateHttpsUrl(value, ALLOWED_PAGE_HOST, "source page URL");
	if ((typeof value === "string" && value.includes("?")) || !page.pathname.startsWith("/wiki/File:")) {
		fail(400, "Unsupported Wikimedia Commons file URL.");
	}
	let title: string;
	try {
		title = decodeURIComponent(page.pathname.slice("/wiki/".length)).replace(/_/g, " ");
	} catch {
		return fail(400, "Invalid source page URL.");
	}
	if (!title.startsWith("File:") || title.length > 255 || containsControlCharacters(title) || title.includes("\\")) {
		fail(400, "Invalid source page URL.");
	}
	const path = title.slice("File:".length).split("/").map((part) =>
		encodeURIComponent(part.replace(/ /g, "_"))).join("/");
	return { url: `https://${ALLOWED_PAGE_HOST}/wiki/File:${path}`, title };
}

function canonicalImageUrl(value: unknown): string {
	const image = validateHttpsUrl(value, ALLOWED_IMAGE_HOST, "image URL");
	const queryStart = typeof value === "string" ? value.indexOf("?") : -1;
	const rawQuery = typeof value === "string" && queryStart !== -1 ? value.slice(queryStart + 1) : undefined;
	if (rawQuery !== undefined) {
		const seen = new Set<string>();
		for (const entry of rawQuery.split("&")) {
			const match = /^(utm_source|utm_medium|utm_campaign)=([A-Za-z0-9_-]{1,64})$/.exec(entry);
			if (!match || seen.has(match[1]!)) fail(400, "Unsupported Wikimedia Commons tracking parameter.");
			seen.add(match[1]!);
		}
	}
	const match = /^\/wikipedia\/commons\/([a-f0-9])\/([a-f0-9]{2})\/((?:[a-zA-Z0-9._~()-]|%[0-9a-fA-F]{2})+)$/.exec(image.pathname);
	if (!match || match[1] !== match[2]![0]) {
		fail(400, "Unsupported Wikimedia Commons file URL.");
	}
	let filename: string;
	try {
		filename = decodeURIComponent(match[3]!);
	} catch {
		return fail(400, "Invalid Wikimedia Commons file URL.");
	}
	if (containsControlCharacters(filename) || /[/\\]/.test(filename) || filename === "." || filename === "..") {
		fail(400, "Invalid Wikimedia Commons file URL.");
	}
	const encoded = encodeURIComponent(filename).replace(/[!'*]/g, (character) =>
		`%${character.charCodeAt(0).toString(16).toUpperCase()}`);
	return `https://${ALLOWED_IMAGE_HOST}/wikipedia/commons/${match[1]}/${match[2]}/${encoded}`;
}

export function validateResearchMediaUrls(sourcePageUrl: unknown, imageUrl: unknown): {
	sourcePageUrl: string;
	imageUrl: string;
	title: string;
} {
	const page = canonicalPageUrl(sourcePageUrl);
	return { sourcePageUrl: page.url, imageUrl: canonicalImageUrl(imageUrl), title: page.title };
}

export function isPublicIpv4(address: string): boolean {
	if (!isIPv4(address)) return false;
	const octets = address.split(".").map(Number);
	const [a, b, c] = octets as [number, number, number, number];
	return !(
		a === 0 || a === 10 || a === 127 || a >= 224 ||
		(a === 100 && b! >= 64 && b! <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b! >= 16 && b! <= 31) ||
		(a === 192 && b === 0 && c === 0) ||
		(a === 192 && b === 0 && c === 2) ||
		(a === 192 && b === 88 && c === 99) ||
		(a === 192 && b === 168) ||
		(a === 198 && (b === 18 || b === 19)) ||
		(a === 198 && b === 51 && c === 100) ||
		(a === 203 && b === 0 && c === 113)
	);
}

async function vettedIpv4(hostname: string): Promise<string> {
	let addresses: Array<{ address: string; family: number }>;
	try {
		addresses = await lookup(hostname, { all: true, verbatim: true, family: 4 });
	} catch {
		return fail(502, "The Wikimedia source could not be reached.");
	}
	if (!addresses.length || addresses.some(({ address, family }) => family !== 4 || !isPublicIpv4(address))) {
		return fail(400, "The Wikimedia source resolved to a prohibited address.");
	}
	return addresses[0]!.address;
}

export function validateRemoteResponse(
	status: number,
	contentLength: string | undefined,
	contentEncoding: string | undefined,
	maxBytes: number,
): void {
	if (status >= 300 && status < 400) fail(502, "Wikimedia redirects are not accepted.");
	if (status !== 200 || (contentEncoding && contentEncoding !== "identity")) {
		fail(502, "The Wikimedia source returned an invalid response.");
	}
	if (contentLength !== undefined &&
		(!/^(0|[1-9]\d*)$/.test(contentLength) || Number(contentLength) > maxBytes)) {
		fail(413, "The remote image is too large.");
	}
}

function boundedHttpsRequest(url: URL, maxBytes: number): Promise<{ bytes: Buffer; contentType: string }> {
	return new Promise((resolve, reject) => {
		let request: ClientRequest | undefined;
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			request?.destroy();
			reject(createError({ statusCode: 504, statusMessage: "The Wikimedia source timed out." }));
		}, MAX_REMOTE_FETCH_MS);
		const addressPromise = vettedIpv4(url.hostname);
		void addressPromise.then((address) => {
			if (timedOut) return;
			const agent = new Agent({
				keepAlive: false,
				lookup: (_hostname, _options, callback) => callback(null, address, 4),
			});
			request = httpsRequest(url, {
				method: "GET",
				agent,
				family: 4,
				headers: {
					"User-Agent": "KerkraderResearchMediaImport/1.0",
					"Accept": "image/jpeg,image/png,image/webp,application/json",
					"Accept-Encoding": "identity",
				},
			}, (response) => {
				const status = response.statusCode ?? 0;
				response.on("error", () => {
					clearTimeout(timer);
					agent.destroy();
					reject(createError({
						statusCode: tooLarge ? 413 : 502,
						statusMessage: tooLarge ? "The remote image is too large." : "The remote response was interrupted.",
					}));
				});
				if (status >= 300 && status < 400) {
					response.resume();
					clearTimeout(timer);
					agent.destroy();
					reject(createError({ statusCode: 502, statusMessage: "Wikimedia redirects are not accepted." }));
					return;
				}
				try {
					validateRemoteResponse(
						status,
						response.headers["content-length"],
						response.headers["content-encoding"],
						maxBytes,
					);
				} catch (error) {
					response.resume();
					clearTimeout(timer);
					agent.destroy();
					reject(error);
					return;
				}
				const chunks: Buffer[] = [];
				let size = 0;
				let tooLarge = false;
				response.on("data", (chunk: Buffer | string) => {
					const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
					size += buffer.length;
					if (size > maxBytes) {
						tooLarge = true;
						response.destroy();
						request?.destroy();
						return;
					}
					chunks.push(buffer);
				});
				response.on("end", () => {
					clearTimeout(timer);
					agent.destroy();
					if (!size) {
						reject(createError({ statusCode: 400, statusMessage: "The remote image is empty." }));
						return;
					}
					resolve({
						bytes: Buffer.concat(chunks, size),
						contentType: (response.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase(),
					});
				});
			});
			request.on("error", () => {
				clearTimeout(timer);
				agent.destroy();
				reject(createError({ statusCode: 502, statusMessage: "The Wikimedia source could not be fetched." }));
			});
			request.end();
		}).catch((error) => {
			clearTimeout(timer);
			reject(error);
		});
	});
}

export async function fetchTrustedWikimediaUrl(url: URL, maxBytes: number): Promise<{
	bytes: Buffer;
	contentType: string;
}> {
	if (activeRemoteFetches >= MAX_PARALLEL_REMOTE_FETCHES) {
		fail(429, "Too many concurrent Wikimedia imports.");
	}
	activeRemoteFetches += 1;
	try {
		return await boundedHttpsRequest(url, maxBytes);
	} finally {
		activeRemoteFetches -= 1;
	}
}

function plainMetadata(value: unknown): string {
	if (typeof value !== "string") return "";
	return value
		.replace(/<[^>]*>/g, " ")
		.replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
		.replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&quot;/gi, "\"")
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/\s+/g, " ")
		.trim();
}

function normalizedAuthor(value: string): string {
	return value.normalize("NFKC").toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, "");
}

function canonicalLicenseUrl(value: string): string {
	return REUSABLE_LICENSES.find(({ url }) => value === url || value === url.slice(0, -1))?.url ?? value;
}

export function verifyCommonsLicenseEvidence(
	metadata: Record<string, unknown>,
	request: { author: string; licenseId: string; licenseUrl: string },
): { licenseId: string; licenseUrl: string } {
	const licenseName = metadata.LicenseShortName &&
		typeof metadata.LicenseShortName === "object"
		? plainMetadata((metadata.LicenseShortName as Record<string, unknown>).value)
		: "";
	const rawLicenseUrl = metadata.LicenseUrl && typeof metadata.LicenseUrl === "object"
		? (metadata.LicenseUrl as Record<string, unknown>).value
		: "";
	const licenseUrl = typeof rawLicenseUrl === "string"
		? rawLicenseUrl.match(/href=["'](https:\/\/creativecommons\.org\/[^"']+)["']/i)?.[1] ??
			plainMetadata(rawLicenseUrl)
		: "";
	const match = REUSABLE_LICENSES.find((license) =>
		license.id.toLowerCase() === licenseName.toLowerCase() &&
		license.id.toLowerCase() === request.licenseId.trim().toLowerCase() &&
		license.url === canonicalLicenseUrl(licenseUrl) &&
		license.url === canonicalLicenseUrl(request.licenseUrl));
	if (!match) fail(422, "Commons does not confirm a supported compatible license.");

	const artist = metadata.Artist && typeof metadata.Artist === "object"
		? plainMetadata((metadata.Artist as Record<string, unknown>).value)
		: "";
	const requestedAuthor = normalizedAuthor(request.author);
	if (!artist || requestedAuthor.length < 2 ||
		!normalizedAuthor(artist).includes(requestedAuthor)) {
		fail(422, "The supplied author does not match Commons attribution metadata.");
	}
	return { licenseId: match.id, licenseUrl: match.url };
}

function requestText(value: unknown, field: string, maximum: number): string {
	if (typeof value !== "string") fail(400, `Invalid ${field}.`);
	const result = value.trim();
	const hasControlCharacters = [...result].some((character) => {
		const code = character.charCodeAt(0);
		return (code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31);
	});
	if (!result || result.length > maximum || hasControlCharacters) {
		fail(400, `Invalid ${field}.`);
	}
	return result;
}

function readInput(body: Record<string, unknown>) {
	const allowed = new Set([
		"sourcePageUrl", "imageUrl", "author", "credit", "licenseId",
		"licenseUrl", "description", "version", "idempotencyKey",
	]);
	if (Object.keys(body).some((field) => !allowed.has(field))) fail(400, "Unexpected media import fields.");
	if (!Number.isInteger(body.version) || Number(body.version) < 1) fail(400, "A valid draft version is required.");
	const urls = validateResearchMediaUrls(body.sourcePageUrl, body.imageUrl);
	const licenseUrl = validateHttpsUrl(body.licenseUrl, "creativecommons.org", "license URL");
	if (licenseUrl.search) fail(400, "Invalid license URL.");
	return {
		...urls,
		author: requestText(body.author, "author", 200),
		credit: requestText(body.credit, "credit", 300),
		licenseId: requestText(body.licenseId, "license identifier", 100),
		licenseUrl: canonicalLicenseUrl(licenseUrl.href),
		description: requestText(body.description, "accessible description", 300),
		version: Number(body.version),
		idempotencyKey: requireIdempotencyKey(body.idempotencyKey),
	};
}

function assertPhotoNotAttached(church: ManagedChurch, input: ResearchPhotoImportInput): void {
	if (church.management.photos.some((photo) => {
		let imageUrl = photo.imageUrl;
		let source = photo.source;
		try { imageUrl = canonicalImageUrl(imageUrl); } catch { /* Retain legacy value. */ }
		try { source = canonicalPageUrl(source).url; } catch { /* Retain legacy value. */ }
		return imageUrl === input.imageUrl ||
			(source === input.sourcePageUrl && photo.creator?.toLocaleLowerCase() === input.author.toLocaleLowerCase());
	})) {
		fail(409, "This Commons photo is already attached to the draft.");
	}
}

export function verifyCommonsFileEvidence(payload: unknown, input: {
	title: string;
	imageUrl: string;
	sourcePageUrl: string;
}): Record<string, unknown> {
	const pages = payload && typeof payload === "object" &&
		(payload as Record<string, unknown>).query &&
		typeof (payload as Record<string, unknown>).query === "object"
		? ((payload as { query: { pages?: unknown } }).query.pages)
		: undefined;
	const page = Array.isArray(pages) ? pages[0] : undefined;
	const info = page && typeof page === "object" &&
		Array.isArray((page as Record<string, unknown>).imageinfo)
		? ((page as { imageinfo: unknown[] }).imageinfo[0])
		: undefined;
	if (!page || typeof page !== "object" ||
		typeof (page as Record<string, unknown>).title !== "string" ||
		((page as { title: string }).title).replace(/_/g, " ") !== input.title ||
		!info || typeof info !== "object") {
		fail(422, "Commons could not verify this file.");
	}
	const imageInfo = info as Record<string, unknown>;
	let urls: ReturnType<typeof validateResearchMediaUrls>;
	try {
		urls = validateResearchMediaUrls(imageInfo.descriptionurl, imageInfo.url);
	} catch {
		return fail(422, "The supplied image and source page do not match Commons.");
	}
	if (urls.imageUrl !== input.imageUrl || urls.sourcePageUrl !== input.sourcePageUrl ||
		!imageInfo.extmetadata || typeof imageInfo.extmetadata !== "object" || Array.isArray(imageInfo.extmetadata)) {
		fail(422, "The supplied image and source page do not match Commons.");
	}
	return imageInfo.extmetadata as Record<string, unknown>;
}

async function readCommonsEvidence(input: ReturnType<typeof readInput>) {
	const endpoint = new URL("https://commons.wikimedia.org/w/api.php");
	endpoint.searchParams.set("action", "query");
	endpoint.searchParams.set("titles", input.title);
	endpoint.searchParams.set("prop", "imageinfo");
	endpoint.searchParams.set("iiprop", "url|extmetadata");
	endpoint.searchParams.set("format", "json");
	endpoint.searchParams.set("formatversion", "2");
	const response = await fetchTrustedWikimediaUrl(endpoint, 256 * 1024);
	if (response.contentType !== "application/json") fail(502, "Commons license metadata was unavailable.");
	let payload: unknown;
	try {
		payload = JSON.parse(response.bytes.toString("utf8"));
	} catch {
		return fail(502, "Commons returned invalid license metadata.");
	}
	return verifyCommonsFileEvidence(payload, input);
}

export async function createResearchPhotoImport(
	id: string,
	body: Record<string, unknown>,
	principal: ResearchPrincipal,
	audit: (target?: string | null, statusCode?: number) => ResearchAuditEvent,
	event: H3Event,
	overrides: Partial<ResearchPhotoImportServices> = {},
): Promise<{ result: unknown; auditRecorded: boolean; target: string }> {
	const services: ResearchPhotoImportServices = { ...defaultResearchPhotoImportServices, ...overrides };
	if (!/^[\w-]{1,128}$/.test(id)) fail(400, "Invalid church ID.");
	const input = readInput(body);
	const requestHash = hashResearchPayload({ action: "import-commons-photo", id, ...input });
	const legacyPage = new URL(body.sourcePageUrl as string);
	const legacyImage = new URL(body.imageUrl as string);
	const legacyLicense = new URL(body.licenseUrl as string);
	const legacyRequestHash = hashResearchPayload({
		action: "import-commons-photo", id, ...input,
		sourcePageUrl: legacyPage.href,
		imageUrl: legacyImage.href,
		title: decodeURIComponent(legacyPage.pathname.slice("/wiki/".length)),
		licenseUrl: legacyLicense.href,
	});
	const replay = await services.getReplay(principal.id, input.idempotencyKey, requestHash, event, Date.now(), legacyRequestHash);
	if (replay !== undefined) return { result: replay, auditRecorded: false, target: id };

	const before = await services.getChurch(id, event);
	if (!before || before.management?.status !== "draft") {
		fail(404, "Draft church not found.");
	}
	if (before.management.version !== input.version) fail(409, "Draft changed; refresh before importing.");
	assertPhotoNotAttached(before, input);

	const evidence = verifyCommonsLicenseEvidence(await services.fetchEvidence(input), input);
	const remoteImage = await services.fetchImage(new URL(input.imageUrl), MAX_REMOTE_FETCH_BYTES);
	const processed = await services.processImage(remoteImage.bytes, remoteImage.contentType);

	const current = await services.getChurch(id, event);
	if (!current || current.management?.status !== "draft") fail(404, "Draft church not found.");
	if (current.management.version !== input.version) fail(409, "Draft changed; refresh before importing.");
	assertPhotoNotAttached(current, input);

	const photoId = randomUUID();
	const cleanupId = `cleanup:${randomUUID()}`;
	const originalKey = `media/churches/${photoId}/original.webp` as const;
	const thumbnailKey = `media/churches/${photoId}/thumbnail.webp` as const;
	const cleanupCreatedAt = Date.now();
	const cleanupRecord = {
		id: cleanupId,
		recordType: "media-cleanup" as const,
		churchId: id,
		keys: [originalKey, thumbnailKey] as [string, string],
		status: "pending" as const,
		attempts: 0,
		createdAt: cleanupCreatedAt,
		nextAttemptAt: cleanupCreatedAt + 5 * 60_000,
	};
	await services.saveCleanup(cleanupRecord, event);
	const assets = await services.storePhoto(
		event,
		photoId,
		processed.original,
		processed.thumbnail,
	);

	const photo: ChurchPhotoMetadata = {
		id: photoId,
		...assets,
		source: input.sourcePageUrl,
		creator: input.author,
		license: evidence.licenseId,
		attribution: input.credit,
		description: input.description,
		imageUrl: input.imageUrl,
		licenseUrl: evidence.licenseUrl,
		reviewStatus: "pending",
	};
	const management = current.management;
	const photos = [...management.photos, photo];
	const church: ManagedChurch = {
		...current,
		mediaKey: management.primaryPhotoId
			? current.mediaKey
			: assets.thumbnailKey,
		management: {
			...management,
			photos,
			primaryPhotoId: management.primaryPhotoId ?? photoId,
			version: input.version + 1,
		},
	};
	const result = {
		church: toResearchChurchView(church),
		photo,
	};
	const now = Date.now();
	await services.transact(
		church,
		input.version,
		makeResearchIdempotencyRecord(principal.id, input.idempotencyKey, requestHash, result, now),
		audit(id, 200),
		event,
		now,
		cleanupId,
	);
	return { result, auditRecorded: true, target: id };
}

type ResearchPhotoImportInput = ReturnType<typeof readInput>;
type ResearchPhotoImportServices = {
	getReplay: typeof getIdempotentResult;
	getChurch: (id: string, event: H3Event) => Promise<ManagedChurch | undefined>;
	fetchEvidence: (input: ResearchPhotoImportInput) => Promise<Record<string, unknown>>;
	fetchImage: typeof fetchTrustedWikimediaUrl;
	processImage: typeof processChurchPhoto;
	saveCleanup: typeof savePendingMediaCleanup;
	storePhoto: typeof storeChurchPhoto;
	transact: typeof transactResearchChurchWrite;
};

const defaultResearchPhotoImportServices: ResearchPhotoImportServices = {
	getReplay: getIdempotentResult,
	getChurch: async (id, event) => await getChurchById(id, event) as ManagedChurch | undefined,
	fetchEvidence: readCommonsEvidence,
	fetchImage: fetchTrustedWikimediaUrl,
	processImage: processChurchPhoto,
	saveCleanup: savePendingMediaCleanup,
	storePhoto: storeChurchPhoto,
	transact: transactResearchChurchWrite,
};
