import { getRouterParam, readBody } from "h3";
import { getChallenge } from "../../../../repositories/challenges";
import { requireAdmin } from "../../../../utils/admin-auth";
import { buildPublishedChallengeSnapshot } from "../../../../utils/challenge-management";
import { requireChallengeDate } from "../../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const date = requireChallengeDate(getRouterParam(event, "date"));
	const body = await readBody(event);
	const challenge = await getChallenge(date, event);
	if (!challenge || challenge.status !== "draft" ||
		!Number.isInteger(body?.version) || body.version !== challenge.version) {
		throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd. Vernieuw de pagina." });
	}
	await buildPublishedChallengeSnapshot(
		challenge,
		event,
		String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true",
	);
	return { valid: true };
});
