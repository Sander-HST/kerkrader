import { randomUUID } from "node:crypto";
import { createError } from "h3";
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
};

export type ChurchInput = Omit<ChurchAdminView,
	"id" | "location" | "mediaKey" | "enabled" | "legacy" | "photos" | "primaryPhotoId" | "version"
> & { version?: number };

export function hasPrimaryChurchPhoto(management: ChurchManagementRecord): boolean {
	const primary = management.photos.find((photo) => photo.id === management.primaryPhotoId);
	return Boolean(primary &&
		/^media\/churches\/[0-9a-f-]{36}\/original\.webp$/.test(primary.originalKey) &&
		/^media\/churches\/[0-9a-f-]{36}\/thumbnail\.webp$/.test(primary.thumbnailKey) &&
		["source", "creator", "license", "attribution", "description"]
			.every((field) => typeof primary[field as keyof typeof primary] === "string" &&
				Boolean(String(primary[field as keyof typeof primary]).trim())));
}

const STATUSES = new Set<ChurchStatus>(["draft", "available", "archived"]);
const INPUT_FIELDS = new Set([
	"name", "place", "country", "address", "coordinates", "clue",
	"historicalDescription", "difficulty", "tags", "status", "version",
]);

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

export function toChurchAdminView(church: Church): ChurchAdminView {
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
	};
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
