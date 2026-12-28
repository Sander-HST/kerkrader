import { randomUUID } from "node:crypto";
import { createError } from "h3";
import type {
	ChurchResearchMetadata,
	ChurchResearchSource,
	ResearchVerificationStatus,
} from "../../app/game/models";
import type {
	Church,
	ChurchManagementRecord,
	ChurchPhotoMetadata,
	ChurchStatus,
	ManagedChurch,
} from "../repositories/churches";

export type ChurchAdminView = {
	id: string;
	name: string;
	place: string;
	country: string;
	address: string;
	location: string;
	coordinates: Church["coordinates"];
	clue: string;
	historicalDescription: string;
	mediaKey: Church["mediaKey"];
	enabled: boolean;
	difficulty: number | null;
	tags: string[];
	status: ChurchStatus;
	version: number;
	legacy: boolean;
	photos: ChurchPhotoMetadata[];
	primaryPhotoId: string | null;
	research: ChurchResearchMetadata;
	duplicateFlags: ChurchDuplicateFlag[];
	duplicateScanStatus: "available" | "unavailable";
};

export type ChurchInput = Omit<ChurchAdminView,
	"id" | "location" | "mediaKey" | "enabled" | "legacy" | "photos" | "primaryPhotoId" | "version" | "duplicateFlags" | "duplicateScanStatus"
> & { version?: number; research: ChurchResearchMetadata };

export type ChurchDuplicateKind =
	"exact-osm" | "exact-wikidata" | "exact-rijksmonument" | "nearby" | "name";

export type ChurchDuplicateFlag = {
	kind: ChurchDuplicateKind;
	churchIds: string[];
	normalizedId?: string;
};

export function hasPrimaryChurchPhoto(management: ChurchManagementRecord): boolean {
	const primary = management.photos.find((photo) => photo.id === management.primaryPhotoId);
	return Boolean(primary &&
		/^media\/churches\/[0-9a-f-]{36}\/original\.webp$/.test(primary.originalKey) &&
		/^media\/churches\/[0-9a-f-]{36}\/thumbnail\.webp$/.test(primary.thumbnailKey) &&
		primary.reviewStatus !== "pending" &&
		primary.reviewStatus !== "rejected" &&
		["source", "creator", "license", "attribution", "description"]
			.every((field) => typeof primary[field as keyof typeof primary] === "string" &&
				Boolean(String(primary[field as keyof typeof primary]).trim())));
}

const STATUSES = new Set<ChurchStatus>(["draft", "available", "archived"]);
const INPUT_FIELDS = new Set([
	"name", "place", "country", "address", "coordinates", "clue",
	"historicalDescription", "difficulty", "tags", "status", "version", "research",
]);

export function emptyChurchResearch(): ChurchResearchMetadata {
	return {
		verificationStatus: "unverified",
		osm: null,
		wikidataQid: null,
		rijksmonumentId: null,
		sources: [],
		retrievedAt: null,
		verifiedAt: null,
	};
}

function normalizedText(value: string): string {
	return value.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLocaleLowerCase("nl")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

function normalizePositiveId(value: string): string | null {
	if (!/^[0-9]+$/.test(value)) return null;
	const normalized = value.replace(/^0+/, "");
	return normalized || null;
}

function normalizeWikidataQid(value: string): string | null {
	const match = /^Q([0-9]+)$/i.exec(value.trim());
	if (!match) return null;
	const id = normalizePositiveId(match[1]!);
	return id ? `Q${id}` : null;
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
	const toRadians = (degrees: number) => degrees * Math.PI / 180;
	const lat1 = toRadians(a.lat);
	const lat2 = toRadians(b.lat);
	const deltaLat = lat2 - lat1;
	const deltaLng = toRadians(b.lng - a.lng);
	const h = Math.sin(deltaLat / 2) ** 2 +
		Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
	return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function findChurchDuplicateFlags(church: Church, candidates: Church[]): ChurchDuplicateFlag[] {
	const research = (church as ManagedChurch).management?.research;
	const flags: ChurchDuplicateFlag[] = [];
	const osm = research?.osm?.value;
	if (osm) {
		const normalizedElementId = normalizePositiveId(osm.elementId);
		const matches = candidates.filter((candidate) => {
			if (candidate.id === church.id) return false;
			const candidateOsm = (candidate as ManagedChurch).management?.research?.osm?.value;
			return Boolean(candidateOsm &&
				candidateOsm.elementType === osm.elementType &&
				normalizePositiveId(candidateOsm.elementId) === normalizedElementId);
		});
		if (normalizedElementId && matches.length) flags.push({
			kind: "exact-osm",
			normalizedId: `${osm.elementType}/${normalizedElementId}`,
			churchIds: matches.map((item) => item.id).sort(),
		});
	}
	const normalizedQid = research?.wikidataQid?.value
		? normalizeWikidataQid(research.wikidataQid.value)
		: null;
	if (normalizedQid) {
		const matches = candidates.filter((candidate) => {
			if (candidate.id === church.id) return false;
			const value = (candidate as ManagedChurch).management?.research?.wikidataQid?.value;
			return Boolean(value && normalizeWikidataQid(value) === normalizedQid);
		});
		if (matches.length) flags.push({
			kind: "exact-wikidata",
			normalizedId: normalizedQid,
			churchIds: matches.map((item) => item.id).sort(),
		});
	}
	const rijksmonumentId = research?.rijksmonumentId?.value;
	const normalizedRijksmonumentId = rijksmonumentId ? normalizePositiveId(rijksmonumentId) : null;
	if (normalizedRijksmonumentId) {
		const matches = candidates.filter((candidate) => {
			if (candidate.id === church.id) return false;
			const value = (candidate as ManagedChurch).management?.research?.rijksmonumentId?.value;
			return Boolean(value && normalizePositiveId(value) === normalizedRijksmonumentId);
		});
		if (matches.length) flags.push({
			kind: "exact-rijksmonument",
			normalizedId: normalizedRijksmonumentId,
			churchIds: matches.map((item) => item.id).sort(),
		});
	}
	const currentName = normalizedText(church.name);
	const nameMatches = candidates.filter((candidate) =>
		candidate.id !== church.id &&
		currentName &&
		normalizedText(candidate.name) === currentName);
	if (nameMatches.length) flags.push({
		kind: "name",
		churchIds: nameMatches.map((item) => item.id).sort(),
	});
	const nearbyMatches = candidates.filter((candidate) =>
		candidate.id !== church.id &&
		distanceKm(church.coordinates, candidate.coordinates) <= 0.25);
	if (nearbyMatches.length) flags.push({
		kind: "nearby",
		churchIds: nearbyMatches.map((item) => item.id).sort(),
	});
	return flags;
}

function timestamp(value: unknown, field: string, optional = false): string | null {
	if (optional && (value === undefined || value === null || value === "")) return null;
	if (typeof value !== "string" || value.length > 64) {
		throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	}
	const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:?\d{2})$/;
	const match = iso.exec(value);
	if (!match) throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
	const year = Number(yearText), month = Number(monthText), day = Number(dayText);
	const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText);
	const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
	if (month < 1 || month > 12 || day < 1 || day > daysInMonth ||
		hour > 23 || minute > 59 || second > 59) {
		throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	}
	const parsed = Date.parse(value);
	if (!Number.isFinite(parsed)) throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	return new Date(parsed).toISOString();
}

function provenance(value: unknown, sourceIds: Set<string>): ChurchResearchMetadata["fieldProvenance"] {
	if (value === undefined || value === null) return undefined;
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid field provenance." });
	}
	const result: Record<string, Array<{ sourceId: string; retrievedAt: string; verifiedAt: string | null; note: string | null }>> = {};
	const fields = [
		"name", "place", "country", "address", "coordinates", "clue", "historicalDescription",
		"osm", "wikidata", "rijksmonument",
	] as const;
	for (const field of fields) {
		const entries = (value as Record<string, unknown>)[field];
		if (entries === undefined) continue;
		if (!Array.isArray(entries) || entries.length > 20) {
			throw createError({ statusCode: 400, statusMessage: "Invalid field provenance." });
		}
		result[field] = entries.map((entry) => {
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
				throw createError({ statusCode: 400, statusMessage: "Invalid field provenance." });
			}
			const item = entry as Record<string, unknown>;
			if (Object.keys(item).some((key) => !["sourceId", "retrievedAt", "verifiedAt", "note"].includes(key))) {
				throw createError({ statusCode: 400, statusMessage: "Unexpected field provenance fields." });
			}
			const sourceId = text(item.sourceId, "provenance source ID", 128);
			if (!sourceIds.has(sourceId)) throw createError({ statusCode: 400, statusMessage: "Unknown provenance source ID." });
			return {
				sourceId,
				retrievedAt: timestamp(item.retrievedAt, "provenance retrieval timestamp")!,
				verifiedAt: timestamp(item.verifiedAt, "provenance verification timestamp", true),
				note: item.note === undefined || item.note === null ? null : text(item.note, "provenance note", 500, true) || null,
			};
		});
	}
	if (Object.keys(value as object).some((field) => !fields.includes(field as typeof fields[number]))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected field provenance." });
	}
	return result as ChurchResearchMetadata["fieldProvenance"];
}

function verificationStatus(value: unknown, field: string): ResearchVerificationStatus {
	if (value !== "verified" && value !== "unverified" && value !== "conflicting") {
		throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	}
	return value;
}

function source(value: unknown): ChurchResearchSource {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid research source." });
	}
	const source = value as Record<string, unknown>;
	if (Object.keys(source).some((key) =>
		!["id", "kind", "url", "title", "attribution", "license", "retrievedAt"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected research source fields." });
	}
	const id = text(source.id, "research source id", 128);
	const kind = source.kind;
	if (kind !== "osm" && kind !== "wikidata" && kind !== "rijksmonument" && kind !== "other") {
		throw createError({ statusCode: 400, statusMessage: "Invalid research source kind." });
	}
	if (typeof source.url !== "string" || source.url.length > 2048) {
		throw createError({ statusCode: 400, statusMessage: "Invalid research source URL." });
	}
	let url: URL;
	try {
		url = new URL(source.url);
	} catch {
		throw createError({ statusCode: 400, statusMessage: "Invalid research source URL." });
	}
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
		throw createError({ statusCode: 400, statusMessage: "Invalid research source URL." });
	}
	return {
		id,
		kind,
		url: url.toString(),
		title: source.title === undefined || source.title === null ? null : text(source.title, "research source title", 200, true) || null,
		attribution: source.attribution === undefined || source.attribution === null ? null : text(source.attribution, "research source attribution", 300, true) || null,
		license: source.license === undefined || source.license === null ? null : text(source.license, "research source license", 300, true) || null,
		retrievedAt: timestamp(source.retrievedAt, "research source retrieval timestamp")!,
	};
}

function parseResearch(value: unknown, existing?: Church): ChurchResearchMetadata {
	if (value === undefined) {
		return (existing as ManagedChurch | undefined)?.management?.research ?? emptyChurchResearch();
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid research metadata." });
	}
	const research = value as Record<string, unknown>;
	if (Object.keys(research).some((key) =>
		!["verificationStatus", "osm", "wikidataQid", "rijksmonumentId", "sources", "retrievedAt", "verifiedAt", "fieldProvenance"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected research metadata fields." });
	}
	if (!Array.isArray(research.sources) || research.sources.length > 20) {
		throw createError({ statusCode: 400, statusMessage: "Research sources must contain at most 20 entries." });
	}
	const sources = research.sources.map(source);
	const sourceIds = new Set(sources.map((item) => item.id));
	if (sourceIds.size !== sources.length) {
		throw createError({ statusCode: 400, statusMessage: "Research source IDs must be unique." });
	}
	const verificationStatus = verificationStatusValue(research.verificationStatus, "research verification status");
	const fieldProvenance = provenance(research.fieldProvenance, sourceIds);
	return {
		verificationStatus,
		osm: parseOsm(research.osm, sourceIds),
		wikidataQid: parseQid(research.wikidataQid, sourceIds),
		rijksmonumentId: parseRijksmonument(research.rijksmonumentId, sourceIds),
		sources,
		retrievedAt: timestamp(research.retrievedAt, "research retrieval timestamp", true),
		verifiedAt: timestamp(research.verifiedAt, "research verification timestamp", true),
		...(fieldProvenance ? { fieldProvenance } : {}),
	};
}

function verificationStatusValue(value: unknown, field: string): ResearchVerificationStatus {
	return verificationStatus(value, field);
}

function parseOsm(value: unknown, sourceIds: Set<string>): ChurchResearchMetadata["osm"] {
	if (value === null || value === undefined) return null;
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid OSM reference." });
	}
	const osm = value as Record<string, unknown>;
	if (Object.keys(osm).some((key) => !["value", "verificationStatus", "provenance"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected OSM reference fields." });
	}
	if (!osm.value || typeof osm.value !== "object" || Array.isArray(osm.value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid OSM reference." });
	}
	const normalized = osm.value as Record<string, unknown>;
	if (Object.keys(normalized).some((key) => !["elementType", "elementId"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected OSM reference fields." });
	}
	const elementId = typeof normalized.elementId === "string"
		? normalizePositiveId(normalized.elementId)
		: null;
	if (normalized.elementType !== "node" && normalized.elementType !== "way" && normalized.elementType !== "relation" ||
		!elementId || elementId.length > 20) {
		throw createError({ statusCode: 400, statusMessage: "Invalid normalized OSM reference." });
	}
	return {
		value: { elementType: normalized.elementType, elementId },
		verificationStatus: verificationStatus(osm.verificationStatus, "OSM verification status"),
		...(osm.provenance !== undefined ? { provenance: parseValueProvenance(osm.provenance, sourceIds) } : {}),
	};
}

function parseValueProvenance(value: unknown, sourceIds: Set<string>): NonNullable<ChurchResearchMetadata["osm"]>["provenance"] {
	if (!Array.isArray(value) || value.length > 20) throw createError({ statusCode: 400, statusMessage: "Invalid field provenance." });
	return (value as unknown[]).map((entry) => {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw createError({ statusCode: 400, statusMessage: "Invalid field provenance." });
		const item = entry as Record<string, unknown>;
		if (Object.keys(item).some((key) => !["sourceId", "retrievedAt", "verifiedAt", "note"].includes(key))) {
			throw createError({ statusCode: 400, statusMessage: "Unexpected field provenance fields." });
		}
		const sourceId = text(item.sourceId, "provenance source ID", 128);
		if (!sourceIds.has(sourceId)) throw createError({ statusCode: 400, statusMessage: "Unknown provenance source ID." });
		return {
			sourceId,
			retrievedAt: timestamp(item.retrievedAt, "provenance retrieval timestamp")!,
			verifiedAt: timestamp(item.verifiedAt, "provenance verification timestamp", true),
			note: item.note === undefined || item.note === null ? null : text(item.note, "provenance note", 500, true) || null,
		};
	});
}

function parseQid(value: unknown, sourceIds: Set<string>): ChurchResearchMetadata["wikidataQid"] {
	if (value === null || value === undefined) return null;
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid Wikidata reference." });
	}
	const wrapper = value as Record<string, unknown>;
	if (Object.keys(wrapper).some((key) => !["value", "verificationStatus", "provenance"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected Wikidata reference fields." });
	}
	const qid = typeof wrapper.value === "string" ? normalizeWikidataQid(wrapper.value) : null;
	if (!qid || qid.length > 32) {
		throw createError({ statusCode: 400, statusMessage: "Invalid Wikidata QID." });
	}
	return {
		value: qid,
		verificationStatus: verificationStatus(wrapper.verificationStatus, "Wikidata verification status"),
		...(wrapper.provenance !== undefined
			? { provenance: parseValueProvenance(wrapper.provenance, sourceIds) }
			: {}),
	};
}

function parseRijksmonument(value: unknown, sourceIds: Set<string>): ChurchResearchMetadata["rijksmonumentId"] {
	if (value === null || value === undefined) return null;
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid Rijksmonument reference." });
	}
	const wrapper = value as Record<string, unknown>;
	if (Object.keys(wrapper).some((key) => !["value", "verificationStatus", "provenance"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected Rijksmonument reference fields." });
	}
	const id = typeof wrapper.value === "string" ? normalizePositiveId(wrapper.value) : null;
	if (!id || id.length > 20) {
		throw createError({ statusCode: 400, statusMessage: "Invalid Rijksmonument ID." });
	}
	return {
		value: id,
		verificationStatus: verificationStatus(wrapper.verificationStatus, "Rijksmonument verification status"),
		...(wrapper.provenance !== undefined
			? { provenance: parseValueProvenance(wrapper.provenance, sourceIds) }
			: {}),
	};
}

function text(value: unknown, field: string, maximum: number, optional = false): string {
	if (optional && (value === undefined || value === null)) return "";
	if (typeof value !== "string") {
		throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	}
	const result = value.trim();
	const hasControlCharacters = [...result].some((character) => {
		const code = character.charCodeAt(0);
		return (code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31);
	});
	if ((!optional && !result) || result.length > maximum || hasControlCharacters) {
		throw createError({ statusCode: 400, statusMessage: `Invalid ${field}.` });
	}
	return result;
}

export function toChurchAdminView(
	church: Church,
	duplicateFlags: ChurchDuplicateFlag[] = [],
	duplicateScanStatus: "available" | "unavailable" = "available",
): ChurchAdminView {
	const stored = church as ManagedChurch;
	const management = stored.management;
	const legacy = !management || management.legacy === true;
	const status = management?.status ??
		(church.enabled ? "available" : "archived");
	return {
		id: church.id,
		name: church.name,
		place: management?.place ?? church.location,
		country: management?.country ?? "Nederland",
		address: management?.address ?? "",
		location: church.location,
		coordinates: church.coordinates,
		clue: church.clue,
		historicalDescription: church.historicalDescription,
		mediaKey: church.mediaKey,
		enabled: church.enabled,
		difficulty: management?.difficulty ?? null,
		tags: management?.tags ?? [],
		status,
		version: management?.version ?? 0,
		legacy,
		photos: management?.photos ?? [],
		primaryPhotoId: management?.primaryPhotoId ?? null,
		research: management?.research ?? emptyChurchResearch(),
		duplicateFlags,
		duplicateScanStatus,
	};
}

export async function toChurchAdminDetailView(
	church: Church,
	listCandidates: () => Promise<Church[]>,
): Promise<ChurchAdminView> {
	let candidates: Church[];
	try {
		candidates = await listCandidates();
	} catch {
		return toChurchAdminView(church, [], "unavailable");
	}
	return toChurchAdminView(church, findChurchDuplicateFlags(church, candidates));
}

export function parseChurchInput(value: unknown, existing?: Church): ChurchInput {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw createError({ statusCode: 400, statusMessage: "Church data is required." });
	}
	const input = value as Record<string, unknown>;
	if (Object.keys(input).some((key) => !INPUT_FIELDS.has(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected church fields." });
	}
	const name = text(input.name, "name", 160);
	const place = text(input.place, "place", 120);
	const country = text(input.country, "country", 120);
	const address = text(input.address, "address", 200, true);
	const clue = text(input.clue, "clue", 600);
	const historicalDescription = text(input.historicalDescription, "historical description", 3000);
	const coordinates = input.coordinates;
	if (!coordinates || typeof coordinates !== "object" || Array.isArray(coordinates)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid coordinates." });
	}
	const { lat, lng } = coordinates as Record<string, unknown>;
	if (
		typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
		typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180
	) {
		throw createError({ statusCode: 400, statusMessage: "Invalid coordinates." });
	}
	const difficulty = input.difficulty;
	if (difficulty !== null && (!Number.isInteger(difficulty) || Number(difficulty) < 1 || Number(difficulty) > 5)) {
		throw createError({ statusCode: 400, statusMessage: "Difficulty must be between 1 and 5." });
	}
	if (!Array.isArray(input.tags) || input.tags.length > 20) {
		throw createError({ statusCode: 400, statusMessage: "Invalid tags." });
	}
	const tags = input.tags.map((tag) => text(tag, "tag", 40));
	if (new Set(tags.map((tag) => tag.toLocaleLowerCase())).size !== tags.length) {
		throw createError({ statusCode: 400, statusMessage: "Tags must be unique." });
	}
	if (typeof input.status !== "string" || !STATUSES.has(input.status as ChurchStatus)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church status." });
	}
	const status = input.status as ChurchStatus;
	const version = input.version;
	if (existing) {
		if (!Number.isInteger(version) || version !== toChurchAdminView(existing).version) {
			throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
		}
	} else if (version !== undefined) {
		throw createError({ statusCode: 400, statusMessage: "A new church cannot specify a version." });
	}

	const existingView = existing ? toChurchAdminView(existing) : undefined;
	const isUnchangedLegacyAvailability = existingView?.legacy &&
		existingView.status === "available" && status === "available";
	if (status === "available" && !isUnchangedLegacyAvailability) {
		const current = existing as ManagedChurch | undefined;
		if (!current?.management || !hasPrimaryChurchPhoto(current.management)) {
			throw createError({ statusCode: 400, statusMessage: "A primary, credited church photo is required before availability." });
		}
	}

	return {
		name,
		place,
		country,
		address,
		coordinates: { lat: lat as number, lng: lng as number },
		clue,
		historicalDescription,
		difficulty: difficulty as number | null,
		tags,
		status,
		version: version as number | undefined,
		research: parseResearch(input.research, existing),
	};
}

export function buildManagedChurch(input: ChurchInput, existing?: Church): ManagedChurch {
	const id = existing?.id ?? randomUUID();
	const oldManagement = (existing as ManagedChurch | undefined)?.management;
	const version = existing ? input.version! + 1 : 1;
	const management: ChurchManagementRecord = {
		status: input.status,
		place: input.place,
		country: input.country,
		address: input.address,
		difficulty: input.difficulty,
		tags: input.tags,
		photos: oldManagement?.photos ?? [],
		primaryPhotoId: oldManagement?.primaryPhotoId ?? null,
		version,
		...(existing && !oldManagement ? { legacy: true } : oldManagement?.legacy ? { legacy: true } : {}),
		research: input.research,
	};
	const primary = management.photos.find((photo) => photo.id === management.primaryPhotoId);
	return {
		...(existing ?? {}),
		id,
		name: input.name,
		location: `${input.place}, ${input.country}`,
		coordinates: input.coordinates,
		clue: input.clue,
		historicalDescription: input.historicalDescription,
		mediaKey: primary?.thumbnailKey ?? existing?.mediaKey ??
			`media/churches/${id}/thumbnail.webp`,
		enabled: input.status === "available",
		management,
	};
}
