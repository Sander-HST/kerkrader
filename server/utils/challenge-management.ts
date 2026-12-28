import { createError } from "h3";
import type { DailyChallengeRecord, PublishedChallengeRound } from "../repositories/challenges";
import { getChurchById } from "../repositories/churches";
import type { ChurchSnapshot } from "../repositories/game-sessions";
import { toChurchAdminView } from "./church-management";
import { validateChallengeRoundReferences } from "./challenge-validation";
import { churchSnapshot, validCoordinates } from "./challenge-eligibility";

const MEDIA_KEY_PATTERN = /^media\/churches\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/thumbnail\.webp$/i;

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
