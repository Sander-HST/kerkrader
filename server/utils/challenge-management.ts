import { createError } from "h3";
import type { Coordinates } from "../../app/game/models";
import type { DailyChallengeRecord, PublishedChallengeRound } from "../repositories/challenges";
import type { Church, ManagedChurch } from "../repositories/churches";
import { getChurchById } from "../repositories/churches";
import type { ChurchSnapshot } from "../repositories/game-sessions";
import { hasPrimaryChurchPhoto, toChurchAdminView } from "./church-management";
import { validateChallengeRoundReferences } from "./challenge-validation";

const MEDIA_KEY_PATTERN = /^media\/churches\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/thumbnail\.webp$/i;
const TEST_PLACEHOLDER_CHURCH_IDS = new Set([
	"rolduc",
	"sint-jan",
	"domkerk",
	"martinikerk",
	"grote-kerk-breda",
]);

function validCoordinates(value: Coordinates): boolean {
	return Number.isFinite(value?.lat) && value.lat >= -90 && value.lat <= 90 &&
		Number.isFinite(value?.lng) && value.lng >= -180 && value.lng <= 180;
}

function selectedMediaKey(
	church: Church,
	photoId: string | null,
	allowTestPlaceholders: boolean,
): ChurchSnapshot["mediaKey"] {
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

export function churchSnapshot(
	church: Church,
	photoId: string | null,
	allowTestPlaceholders: boolean,
): ChurchSnapshot {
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

export async function buildPublishedChallengeSnapshot(
	challenge: DailyChallengeRecord,
	event: Parameters<typeof getChurchById>[1],
	allowTestPlaceholders: boolean,
): Promise<PublishedChallengeRound[]> {
	validateChallengeRoundReferences(challenge.rounds);
	const snapshots: PublishedChallengeRound[] = [];
	for (const [index, round] of challenge.rounds.entries()) {
		const church = await getChurchById(round.churchId!, event);
		if (!church) {
			throw createError({ statusCode: 400, statusMessage: "Een gekozen kerk bestaat niet meer." });
		}
		snapshots.push({
			...churchSnapshot(church, round.photoId, allowTestPlaceholders),
			roundId: `round-${index + 1}`,
			sourceVersion: toChurchAdminView(church).version,
		});
	}
	return snapshots;
}

export function publishedChurchSnapshots(
	challenge: DailyChallengeRecord,
): ChurchSnapshot[] {
	const snapshot = challenge.publishedSnapshot;
	if (challenge.status !== "published" || !Array.isArray(snapshot) || snapshot.length !== 5 ||
		snapshot.some((round, index) =>
			round.roundId !== `round-${index + 1}` ||
			!round.id ||
			!round.clue ||
			!MEDIA_KEY_PATTERN.test(round.mediaKey) ||
			!validCoordinates(round.coordinates))) {
		throw createError({ statusCode: 503, statusMessage: "De gepubliceerde uitdaging is tijdelijk niet beschikbaar." });
	}
	return snapshot.map(({ roundId: _roundId, sourceVersion: _sourceVersion, ...church }) => church);
}
