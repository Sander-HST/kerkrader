import { getRouterParam } from "h3";
import { getChallenge } from "../../../../repositories/challenges";
import { requireAdmin } from "../../../../utils/admin-auth";
import { buildPublishedChallengeSnapshot } from "../../../../utils/challenge-management";
import { isValidChallengeDate } from "../../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const date = getRouterParam(event, "date");
	if (!isValidChallengeDate(date)) {
		throw createError({ statusCode: 400, statusMessage: "Gebruik een geldige datum in de vorm JJJJ-MM-DD." });
	}
	const challenge = await getChallenge(date, event);
	if (!challenge) throw createError({ statusCode: 404, statusMessage: "Er bestaat nog geen conceptuitdaging voor deze datum." });
	const rounds = challenge.status === "published"
		? challenge.publishedSnapshot
		: await buildPublishedChallengeSnapshot(
			challenge,
			event,
			String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true",
		);
	if (!rounds || rounds.length !== 5) {
		throw createError({ statusCode: 503, statusMessage: "De uitdaging kan niet worden bekeken." });
	}
	return {
		date,
		rounds: rounds.map((round) => ({
			id: round.roundId,
			clue: round.clue,
			mediaKey: round.mediaKey,
			reveal: {
				name: round.name,
				location: round.location,
				coordinates: round.coordinates,
				historicalDescription: round.historicalDescription,
			},
		})),
	};
});
