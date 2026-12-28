import { createError, readBody } from "h3";
import { getChallenge, publishChallenge } from "../../../repositories/challenges";
import { requireAdmin } from "../../../utils/admin-auth";
import { buildPublishedChallengeSnapshot } from "../../../utils/challenge-management";
import { requireChallengeDate } from "../../../utils/challenge-validation";

export default defineEventHandler(async (event) => {
	await requireAdmin(event);
	const body = await readBody(event);
	if (!body || typeof body !== "object" || Array.isArray(body) ||
		Object.keys(body).some((key) => key !== "confirmed" && key !== "entries") ||
		body.confirmed !== true || !Array.isArray(body.entries) ||
		body.entries.length < 1 || body.entries.length > 90) {
		throw createError({ statusCode: 400, statusMessage: "Bevestig maximaal 90 uitdagingen voor publicatie." });
	}
	const seen = new Set<string>();
	const entries: { date: string; version: number }[] = body.entries.map((entry: unknown) => {
		if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
			Object.keys(entry).some((key) => key !== "date" && key !== "version") ||
			!("date" in entry) || !("version" in entry) ||
			!Number.isSafeInteger(entry.version) || (entry.version as number) < 1) {
			throw createError({ statusCode: 400, statusMessage: "Ongeldige publicatieaanvraag." });
		}
		const date = requireChallengeDate(entry.date);
		if (seen.has(date)) throw createError({ statusCode: 400, statusMessage: "Een datum mag maar één keer voorkomen." });
		seen.add(date);
		return { date, version: entry.version as number };
	});

	const results: { date: string; status: "published" | "skipped" | "error"; message?: string }[] = [];
	for (const { date, version } of entries) {
		try {
			const challenge = await getChallenge(date, event);
			if (challenge?.status === "published") {
				results.push({ date, status: "skipped", message: "Al gepubliceerd." });
				continue;
			}
			if (!challenge || challenge.version !== version) {
				results.push({ date, status: "error", message: "Concept ontbreekt of is gewijzigd. Vernieuw en controleer opnieuw." });
				continue;
			}
			const snapshot = await buildPublishedChallengeSnapshot(
				challenge, event, String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true",
			);
			await publishChallenge(challenge, version, snapshot, event);
			results.push({ date, status: "published" });
		} catch (error) {
			const message = typeof error === "object" && error !== null && "statusCode" in error &&
				(error.statusCode === 400 || error.statusCode === 409) &&
				"statusMessage" in error && typeof error.statusMessage === "string"
				? error.statusMessage : "Publiceren is niet gelukt. Controleer het concept en probeer opnieuw.";
			results.push({ date, status: "error", message });
		}
	}
	return { results };
});
