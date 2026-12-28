import { createError, readBody } from "h3";
import { getChallenge, saveChallengeDraft } from "../../../repositories/challenges";
import { requireAdmin } from "../../../utils/admin-auth";
import { generateChallengeRounds } from "../../../utils/challenge-generator";
import { emptyChallengeDraft, requireChallengeDate } from "../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => key !== "startDate" && key !== "endDate")) {
		throw createError({ statusCode: 400, statusMessage: "Ongeldige generatieaanvraag." });
	}
	const start = requireChallengeDate(body.startDate);
	const end = requireChallengeDate(body.endDate);
	const startTime = Date.parse(`${start}T00:00:00Z`);
	const days = (Date.parse(`${end}T00:00:00Z`) - startTime) / 86_400_000 + 1;
	if (days < 1 || days > 90) {
		throw createError({ statusCode: 400, statusMessage: "Kies een periode van maximaal 90 dagen." });
	}

	const results: { date: string; status: "generated" | "skipped" | "error"; challengeStatus?: "draft" | "published"; version?: number; message?: string }[] = [];
	for (let index = 0; index < days; index++) {
		const date = new Date(startTime + index * 86_400_000).toISOString().slice(0, 10);
		try {
			const existing = await getChallenge(date, event);
			if (existing) {
				results.push({ date, status: "skipped", challengeStatus: existing.status, version: existing.version });
				continue;
			}
			const rounds = await generateChallengeRounds(date, event);
			const draft = await saveChallengeDraft({ ...emptyChallengeDraft(date), rounds }, null, event);
			results.push({ date, status: "generated", challengeStatus: draft.status, version: draft.version });
		} catch (error) {
			// A conditional create can lose a race; never overwrite the winner.
			if (typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 409) {
				try {
					const existing = await getChallenge(date, event);
					if (existing) {
						results.push({ date, status: "skipped", challengeStatus: existing.status, version: existing.version });
						continue;
					}
				} catch {
					// Report the original failure without exposing backend details.
				}
			}
			const message = typeof error === "object" && error !== null && "statusCode" in error &&
				error.statusCode === 409 && "statusMessage" in error && typeof error.statusMessage === "string"
				? error.statusMessage : "Genereren is niet gelukt. Probeer deze datum opnieuw.";
			results.push({ date, status: "error", message });
		}
	}
	return { results };
});
