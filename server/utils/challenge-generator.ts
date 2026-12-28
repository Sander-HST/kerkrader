import { createError, H3Error } from "h3";
import type { H3Event } from "h3";
import { distanceInKm } from "../../app/game/geometry";
import { listChallenges } from "../repositories/challenges";
import type { ChallengeRoundDraft } from "../repositories/challenges";
import { listChurches } from "../repositories/churches";
import type { Church } from "../repositories/churches";
import { churchSnapshot } from "./challenge-eligibility";
import { isValidChallengeDate } from "./challenge-validation";
import { toChurchAdminView } from "./church-management";

type Candidate = {
	church: Church;
	difficulty: number | null;
	count: number;
	nearestDays: number;
	tie: number;
};

function dayNumber(date: string): number {
	return Date.parse(`${date}T00:00:00.000Z`) / 86_400_000;
}

function tieBreak(value: string): number {
	let hash = 2166136261;
	for (const character of value) {
		hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
	}
	return hash >>> 0;
}

function diversity(candidate: Candidate, selected: Candidate[]): number {
	if (!selected.length) return 0;
	const geographic = Math.min(...selected.map(({ church }) =>
		distanceInKm(candidate.church.coordinates, church.coordinates)));
	const knownDifficulties = selected.flatMap(({ difficulty }) => difficulty === null ? [] : [difficulty]);
	const difficulty = candidate.difficulty === null || !knownDifficulties.length
		? 0
		: Math.min(...knownDifficulties.map((value) => Math.abs(candidate.difficulty! - value))) / 4;
	return Math.min(geographic / 500, 1) + difficulty;
}

function hasUsableShape(church: Church): boolean {
	if (!church || typeof church !== "object" ||
		typeof church.name !== "string" || typeof church.location !== "string" ||
		typeof church.clue !== "string" || typeof church.historicalDescription !== "string") return false;
	const management = church.management;
	if (management === undefined || management === null) return true;
	if (typeof management !== "object" || Array.isArray(management)) return false;
	const record = management as Record<string, unknown>;
	return record.legacy === true || (Array.isArray(record.photos) &&
		record.photos.every((photo: unknown) => photo !== null && typeof photo === "object" && !Array.isArray(photo)));
}

export async function generateChallengeRounds(date: string, event: H3Event): Promise<ChallengeRoundDraft[]> {
	if (!isValidChallengeDate(date)) {
		throw createError({ statusCode: 400, statusMessage: "Gebruik een geldige datum in de vorm JJJJ-MM-DD." });
	}
	const [churches, challenges] = await Promise.all([listChurches(event), listChallenges(event)]);
	const allowTestPlaceholders = String(useRuntimeConfig(event).dynamodbUseLocal).toLowerCase() === "true";
	const usage = new Map<string, { count: number; nearestDays: number }>();
	for (const challenge of challenges) {
		if (challenge.id === date || !isValidChallengeDate(challenge.id) || !Array.isArray(challenge.rounds)) continue;
		const days = Math.abs(dayNumber(challenge.id) - dayNumber(date));
		for (const id of new Set(challenge.rounds.map((round) => round?.churchId).filter((value): value is string => Boolean(value)))) {
			const previous = usage.get(id) ?? { count: 0, nearestDays: Infinity };
			usage.set(id, { count: previous.count + 1, nearestDays: Math.min(previous.nearestDays, days) });
		}
	}
	const candidates: Candidate[] = [];
	const seen = new Set<string>();
	for (const church of churches) {
		if (!hasUsableShape(church) || typeof church.id !== "string" ||
			!/^[\w-]{1,128}$/.test(church.id) || seen.has(church.id)) continue;
		try {
			churchSnapshot(church, null, allowTestPlaceholders);
			const difficulty = toChurchAdminView(church).difficulty;
			const stats = usage.get(church.id);
			candidates.push({
				church,
				difficulty: typeof difficulty === "number" && Number.isInteger(difficulty) && difficulty >= 1 && difficulty <= 5
					? difficulty
					: null,
				count: stats?.count ?? 0,
				nearestDays: stats?.nearestDays ?? Infinity,
				tie: tieBreak(`${date}:${church.id}`),
			});
			seen.add(church.id);
		} catch (error) {
			if (!(error instanceof H3Error) || error.statusCode !== 400) throw error;
		}
	}
	if (candidates.length < 5) {
		throw createError({ statusCode: 409, statusMessage: "Er zijn niet genoeg beschikbare kerken met een bruikbare foto om vijf rondes te maken." });
	}
	const selected: Candidate[] = [];
	while (selected.length < 5) {
		candidates.sort((a, b) =>
			a.count - b.count ||
			b.nearestDays - a.nearestDays ||
			diversity(b, selected) - diversity(a, selected) ||
			a.tie - b.tie ||
			(a.church.id < b.church.id ? -1 : a.church.id > b.church.id ? 1 : 0));
		selected.push(candidates.shift()!);
	}
	return selected.map(({ church }) => ({ churchId: church.id, photoId: null }));
}
