import { createError } from "h3";
import { getAmsterdamDate } from "../../app/game/dailyDate.ts";
import type { ChallengeRoundDraft, DailyChallengeRecord } from "../repositories/challenges";

const CHURCH_ID_PATTERN = /^[\w-]{1,128}$/;
const PHOTO_ID_PATTERN = /^[0-9a-f-]{36}$/i;

export function isValidChallengeDate(value: unknown): value is string {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00.000Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function requireChallengeDate(value: unknown, today = getAmsterdamDate()): string {
	if (!isValidChallengeDate(value)) {
		throw createError({ statusCode: 400, statusMessage: "Gebruik een geldige datum in de vorm JJJJ-MM-DD." });
	}
	if (!isValidChallengeDate(today) || value < today) {
		throw createError({ statusCode: 400, statusMessage: "Alleen vandaag of een toekomstige datum kan worden bewerkt." });
	}
	return value;
}

export function requireChallengeMonth(value: unknown): string {
	if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) {
		throw createError({ statusCode: 400, statusMessage: "Geef een geldige maand op in de vorm JJJJ-MM." });
	}
	const [year, month] = value.split("-").map(Number);
	if (!year || !month || month > 12) {
		throw createError({ statusCode: 400, statusMessage: "Geef een geldige maand op in de vorm JJJJ-MM." });
	}
	return value;
}

export function parseChallengeRounds(value: unknown): ChallengeRoundDraft[] {
	if (!Array.isArray(value) || value.length !== 5) {
		throw createError({ statusCode: 400, statusMessage: "Een uitdaging heeft precies vijf rondes nodig." });
	}
	return value.map((round) => {
		if (!round || typeof round !== "object" || Array.isArray(round) ||
			Object.keys(round).some((key) => key !== "churchId" && key !== "photoId")) {
			throw createError({ statusCode: 400, statusMessage: "Ongeldige rondegegevens." });
		}
		const churchId = round.churchId === null || round.churchId === ""
			? null
			: typeof round.churchId === "string" && CHURCH_ID_PATTERN.test(round.churchId)
				? round.churchId
				: undefined;
		const photoId = round.photoId === null || round.photoId === ""
			? null
			: typeof round.photoId === "string" && PHOTO_ID_PATTERN.test(round.photoId)
				? round.photoId
				: undefined;
		if (churchId === undefined || photoId === undefined) {
			throw createError({ statusCode: 400, statusMessage: "Ongeldige kerk- of fotoverwijzing." });
		}
		return { churchId, photoId };
	});
}

export function validateChallengeRoundReferences(rounds: ChallengeRoundDraft[]): void {
	if (rounds.length !== 5 || rounds.some((round) => !round.churchId)) {
		throw createError({ statusCode: 400, statusMessage: "Kies een kerk voor elk van de vijf rondes." });
	}
	if (new Set(rounds.map((round) => round.churchId)).size !== 5) {
		throw createError({ statusCode: 400, statusMessage: "Gebruik vijf verschillende kerken." });
	}
}

export function emptyChallengeDraft(date: string): DailyChallengeRecord {
	const timestamp = new Date().toISOString();
	return {
		id: date,
		status: "draft",
		version: 0,
		rounds: Array.from({ length: 5 }, () => ({ churchId: null, photoId: null })),
		createdAt: timestamp,
		updatedAt: timestamp,
	};
}
