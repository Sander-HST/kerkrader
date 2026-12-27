import { getRouterParam, readBody } from "h3";
import { getChallenge, saveChallengeDraft } from "../../../repositories/challenges";
import { requireAdmin } from "../../../utils/admin-auth";
import {
	emptyChallengeDraft,
	parseChallengeRounds,
	requireChallengeDate,
} from "../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const date = requireChallengeDate(getRouterParam(event, "date"));
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => key !== "version" && key !== "rounds")) {
		throw createError({ statusCode: 400, statusMessage: "Ongeldige conceptuitdaging." });
	}
	const version = body.version;
	if (version !== null && (!Number.isInteger(version) || version < 1)) {
		throw createError({ statusCode: 400, statusMessage: "Ongeldige versie van de uitdaging." });
	}
	const rounds = parseChallengeRounds(body.rounds);
	const existing = await getChallenge(date, event);
	if (version === null && existing) {
		throw createError({ statusCode: 409, statusMessage: "Er bestaat al een uitdaging voor deze datum. Vernieuw de pagina." });
	}
	if (typeof version === "number" && (!existing || existing.status !== "draft" || existing.version !== version)) {
		throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
	}
	const draft = existing ?? emptyChallengeDraft(date);
	return {
		challenge: await saveChallengeDraft(
			{ ...draft, rounds },
			version as number | null,
			event,
		),
	};
});
