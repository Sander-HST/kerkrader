import { getRouterParam, readBody } from "h3";
import { getChallenge, publishChallenge } from "../../../../repositories/challenges";
import { requireAdmin } from "../../../../utils/admin-auth";
import { buildPublishedChallengeSnapshot } from "../../../../utils/challenge-management";
import { requireChallengeDate } from "../../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const date = requireChallengeDate(getRouterParam(event, "date"));
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => key !== "version") ||
		!Number.isInteger(body.version) || body.version < 1) {
		throw createError({ statusCode: 400, statusMessage: "Ongeldige publicatieaanvraag." });
	}
	const challenge = await getChallenge(date, event);
	if (!challenge || challenge.status !== "draft" || challenge.version !== body.version) {
		throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd. Vernieuw de pagina." });
	}
	const snapshot = await buildPublishedChallengeSnapshot(
		challenge,
		event,
		String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true",
	);
	return {
		challenge: await publishChallenge(challenge, body.version, snapshot, event),
	};
});
