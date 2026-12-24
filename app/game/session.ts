import type {
	Coordinates,
	DailyChallenge,
	GameRound,
	GameSession,
	RoundResult,
} from "./models";

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export type RestoreResult =
	| { session: GameSession | null; reason: "missing" | "stale" | "invalid" }
	| { session: GameSession; reason: "restored" };

function isCoordinates(value: unknown): value is Coordinates {
	if (!value || typeof value !== "object") return false;
	const coordinates = value as Coordinates;
	return (
		Number.isFinite(coordinates.lat) &&
		Number.isFinite(coordinates.lng) &&
		coordinates.lat >= -90 &&
		coordinates.lat <= 90 &&
		coordinates.lng >= -180 &&
		coordinates.lng <= 180
	);
}

function isRoundResult(value: unknown, churchId: string): value is RoundResult {
	if (!value || typeof value !== "object") return false;
	const result = value as RoundResult;
	return (
		result.churchId === churchId &&
		typeof result.churchName === "string" &&
		typeof result.location === "string" &&
		isCoordinates(result.correctCoordinates) &&
		Number.isFinite(result.distanceKm) &&
		result.distanceKm >= 0 &&
		Number.isInteger(result.score) &&
		result.score >= 0 &&
		result.score <= 1000 &&
		typeof result.historicalDescription === "string"
	);
}

function isGameRound(value: unknown, churchId: string): value is GameRound {
	if (!value || typeof value !== "object") return false;
	const round = value as GameRound;
	if (round.churchId !== churchId) return false;
	if (round.guess === null && round.result === null) return true;
	if (!round.guess || !round.result) return false;
	return (
		isCoordinates(round.guess.coordinates) &&
		typeof round.guess.submittedAt === "string" &&
		Number.isFinite(Date.parse(round.guess.submittedAt)) &&
		isRoundResult(round.result, churchId)
	);
}

export function isValidGameSession(
	value: unknown,
	challenge: DailyChallenge,
): value is GameSession {
	if (!value || typeof value !== "object") return false;
	const session = value as GameSession;
	const states = ["guessing", "revealing", "completed"];
	if (
		session.challengeId !== challenge.id ||
		session.challengeDate !== challenge.date ||
		!states.includes(session.state) ||
		!Array.isArray(session.churchIds) ||
		!Array.isArray(session.rounds) ||
		session.churchIds.length !== challenge.churchIds.length ||
		session.rounds.length !== challenge.churchIds.length ||
		!challenge.churchIds.every((id, index) => session.churchIds[index] === id) ||
		!session.churchIds.every((id, index) => isGameRound(session.rounds[index], id)) ||
		!Number.isInteger(session.roundIndex) ||
		session.roundIndex < 0 ||
		session.roundIndex >= session.rounds.length ||
		(session.draftGuess !== null && !isCoordinates(session.draftGuess)) ||
		!Number.isInteger(session.totalScore) ||
		session.totalScore < 0 ||
		typeof session.startedAt !== "string" ||
		!Number.isFinite(Date.parse(session.startedAt))
	) {
		return false;
	}

	const resultCount = session.rounds.filter((round) => round.result !== null).length;
	const calculatedScore = session.rounds.reduce(
		(total, round) => total + (round.result?.score ?? 0),
		0,
	);
	if (calculatedScore !== session.totalScore) return false;

	if (session.state === "guessing") {
		return (
			session.completedAt === null &&
			session.rounds[session.roundIndex]?.result === null &&
			resultCount === session.roundIndex
		);
	}
	if (session.state === "revealing") {
		return (
			session.completedAt === null &&
			session.draftGuess === null &&
			session.rounds[session.roundIndex]?.result !== null &&
			resultCount === session.roundIndex + 1
		);
	}
	return (
		session.draftGuess === null &&
		Number.isFinite(Date.parse(session.completedAt ?? "")) &&
		session.roundIndex === session.rounds.length - 1 &&
		resultCount === session.rounds.length
	);
}

export function restoreGameSession(
	storage: StorageLike,
	storageKey: string,
	today: string,
	challenge: DailyChallenge,
): RestoreResult {
	const raw = storage.getItem(storageKey);
	if (raw === null) return { session: null, reason: "missing" };

	let stored: unknown;
	try {
		stored = JSON.parse(raw);
	} catch {
		storage.removeItem(storageKey);
		return { session: null, reason: "invalid" };
	}

	if (
		!stored ||
		typeof stored !== "object" ||
		!("challengeDate" in stored) ||
		typeof stored.challengeDate !== "string"
	) {
		storage.removeItem(storageKey);
		return { session: null, reason: "invalid" };
	}
	if (stored.challengeDate !== today) {
		storage.removeItem(storageKey);
		return { session: null, reason: "stale" };
	}
	if (!isValidGameSession(stored, challenge)) {
		storage.removeItem(storageKey);
		return { session: null, reason: "invalid" };
	}

	return { session: stored, reason: "restored" };
}
