import { getRouterParam } from "h3";
import { getChallenge } from "../../../repositories/challenges";
import { requireAdmin } from "../../../utils/admin-auth";
import { isValidChallengeDate } from "../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const date = getRouterParam(event, "date");
	if (!isValidChallengeDate(date)) {
		throw createError({ statusCode: 400, statusMessage: "Gebruik een geldige datum in de vorm JJJJ-MM-DD." });
	}
	return { challenge: await getChallenge(date, event) ?? null };
});
