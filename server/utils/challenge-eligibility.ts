import { createError } from "h3";
import type { Coordinates } from "../../app/game/models";
import type { Church, ManagedChurch } from "../repositories/churches";
import type { ChurchSnapshot } from "../repositories/game-sessions";
import { hasPrimaryChurchPhoto, toChurchAdminView } from "./church-management.ts";

const MEDIA_KEY_PATTERN = /^media\/churches\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/thumbnail\.webp$/i;
const TEST_PLACEHOLDER_CHURCH_IDS = new Set([
	"rolduc",
	"sint-jan",
	"domkerk",
	"martinikerk",
	"grote-kerk-breda",
]);

export function validCoordinates(value: Coordinates): boolean {
	return Number.isFinite(value?.lat) && value.lat >= -90 && value.lat <= 90 &&
		Number.isFinite(value?.lng) && value.lng >= -180 && value.lng <= 180;
}

function selectedMediaKey(church: Church, photoId: string | null, allowTestPlaceholders: boolean): ChurchSnapshot["mediaKey"] {
	const management = (church as ManagedChurch).management;
	if (management && !management.legacy) {
		const photo = photoId
			? management.photos.find((item) => item.id === photoId)
			: management.photos.find((item) => item.id === management.primaryPhotoId);
		if (!photo || !hasPrimaryChurchPhoto({ ...management, primaryPhotoId: photo.id })) {
			throw createError({ statusCode: 400, statusMessage: "Elke kerk moet een toegeschreven, bruikbare foto hebben." });
		}
		return photo.thumbnailKey;
	}
	if (photoId) {
		throw createError({ statusCode: 400, statusMessage: "De gekozen foto hoort niet bij deze kerk." });
	}
	const view = toChurchAdminView(church);
	if (allowTestPlaceholders && view.legacy && TEST_PLACEHOLDER_CHURCH_IDS.has(church.id) &&
		MEDIA_KEY_PATTERN.test(church.mediaKey)) {
		return church.mediaKey;
	}
	throw createError({ statusCode: 400, statusMessage: "Elke kerk moet een toegeschreven, bruikbare foto hebben." });
}

export function churchSnapshot(church: Church, photoId: string | null, allowTestPlaceholders: boolean): ChurchSnapshot {
	const view = toChurchAdminView(church);
	if (!church.enabled || view.status !== "available") {
		throw createError({ statusCode: 400, statusMessage: "Alle kerken moeten beschikbaar zijn in de catalogus." });
	}
	if (!church.name.trim() || !church.location.trim() || !view.clue.trim() ||
		!view.historicalDescription.trim() || !validCoordinates(church.coordinates)) {
		throw createError({ statusCode: 400, statusMessage: "Elke kerk moet een naam, clue, beschrijving en geldige coördinaten hebben." });
	}
	return {
		id: church.id,
		name: church.name,
		location: church.location,
		coordinates: church.coordinates,
		clue: church.clue,
		historicalDescription: church.historicalDescription,
		mediaKey: selectedMediaKey(church, photoId, allowTestPlaceholders),
	};
}

export function isChurchEligibleForChallenge(church: Church, allowTestPlaceholders: boolean): boolean {
	const photoIds = [
		null,
		...((church as ManagedChurch).management?.photos ?? [])
			.map((photo) => photo.id)
			.filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
	];
	for (const photoId of photoIds) {
		try {
			churchSnapshot(church, photoId, allowTestPlaceholders);
			return true;
		} catch (error) {
			if (!(error instanceof Error && "statusCode" in error && error.statusCode === 400)) throw error;
		}
	}
	return false;
}
