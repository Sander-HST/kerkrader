import { distanceInKm, MAX_ROUND_SCORE, scoreForDistance } from "./geometry.ts";
import { isValidGameSession } from "./session.ts";
import type {
	Coordinates,
	ChurchPrompt,
	DailyChallenge,
	GameProvider,
	GameResult,
	GameSession,
	RoundResult,
} from "./models";

interface MockChurch {
	id: string;
	prompt: ChurchPrompt;
	name: string;
	location: string;
	coordinates: Coordinates;
	historicalDescription: string;
}

const mockChurches: MockChurch[] = [
	{
		id: "rolduc",
		prompt: {
			id: "rolduc",
			mediaKey: "media/churches/4ecb7e5d-24b1-4efb-a096-22f8d32747c1/thumbnail.webp",
			clue: "Je zoekt een kerk in een heuvelachtige grensstreek. De kerk maakt deel uit van een uitgestrekt abdijcomplex.",
		},
		name: "Abdijkerk Rolduc",
		location: "Kerkrade, Limburg",
		coordinates: { lat: 50.8688, lng: 6.0648 },
		historicalDescription:
			"De romaanse abdijkerk is onderdeel van het historische abdijcomplex Rolduc.",
	},
	{
		id: "sint-jan",
		prompt: {
			id: "sint-jan",
			mediaKey: "media/churches/9a0124ce-ef55-4c65-970b-3cc911e713e8/thumbnail.webp",
			clue: "Deze Brabantse stad heeft een historische binnenstad met een opvallend groot gotisch kerkgebouw.",
		},
		name: "Sint-Janskathedraal",
		location: "'s-Hertogenbosch, Noord-Brabant",
		coordinates: { lat: 51.6994, lng: 5.3048 },
		historicalDescription:
			"De Sint-Janskathedraal is een markant voorbeeld van Brabantse gotiek.",
	},
	{
		id: "domkerk",
		prompt: {
			id: "domkerk",
			mediaKey: "media/churches/0e7f2a31-7c84-4386-b67c-96eed0392a45/thumbnail.webp",
			clue: "In deze stad herinneren een kerk en een vrijstaande middeleeuwse toren aan een voormalige kathedraal.",
		},
		name: "Domkerk",
		location: "Utrecht",
		coordinates: { lat: 52.0907, lng: 5.1214 },
		historicalDescription:
			"De Domkerk en de Domtoren stonden ooit met elkaar verbonden; de ruimte ertussen bleef open na de storm van 1674.",
	},
	{
		id: "martinikerk",
		prompt: {
			id: "martinikerk",
			mediaKey: "media/churches/b65286d8-6dad-498d-b7fa-85e9c7525e21/thumbnail.webp",
			clue: "De skyline van deze noordelijke provinciehoofdstad wordt al eeuwen door een hoge kerktoren bepaald.",
		},
		name: "Martinikerk",
		location: "Groningen",
		coordinates: { lat: 53.2194, lng: 6.5682 },
		historicalDescription:
			"De Martinikerk staat aan de Grote Markt; de naastgelegen Martinitoren is een van de herkenningspunten van Groningen.",
	},
	{
		id: "grote-kerk-breda",
		prompt: {
			id: "grote-kerk-breda",
			mediaKey: "media/churches/6a3d8b27-07a1-4bc4-89cb-394da5d287e2/thumbnail.webp",
			clue: "Deze kerk staat op de Grote Markt van een Brabantse stad die bekendstaat om haar historische band met het Huis Nassau.",
		},
		name: "Grote Kerk",
		location: "Breda, Noord-Brabant",
		coordinates: { lat: 51.5898, lng: 4.7758 },
		historicalDescription:
			"De Grote Kerk is een laatgotisch kerkgebouw op de Grote Markt van Breda.",
	},
];

const churchById = new Map(mockChurches.map((church) => [church.id, church]));
const BASE_CHURCH_IDS = mockChurches.map(({ id }) => id);

function dayOffset(date: string): number {
	const [year, month, day] = date.split("-").map(Number);
	if (year === undefined || month === undefined || day === undefined ||
		![year, month, day].every(Number.isFinite)) {
		throw new RangeError("Challenge date must contain a numeric year, month, and day.");
	}
	return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function isCoordinates(value: Coordinates): boolean {
	return (
		Number.isFinite(value.lat) &&
		Number.isFinite(value.lng) &&
		value.lat >= -90 &&
		value.lat <= 90 &&
		value.lng >= -180 &&
		value.lng <= 180
	);
}

function createRoundResult(church: MockChurch, guess: Coordinates): RoundResult {
	const distanceKm = distanceInKm(guess, church.coordinates);

	return {
		churchId: church.id,
		churchName: church.name,
		location: church.location,
		correctCoordinates: church.coordinates,
		distanceKm,
		score: scoreForDistance(distanceKm),
		historicalDescription: church.historicalDescription,
	};
}

export const mockGameProvider = {
	getDailyChallenge(date: string): DailyChallenge {
		const offset = ((dayOffset(date) % BASE_CHURCH_IDS.length) + BASE_CHURCH_IDS.length) % BASE_CHURCH_IDS.length;
		const churchIds = [
			...BASE_CHURCH_IDS.slice(offset),
			...BASE_CHURCH_IDS.slice(0, offset),
		];

		return { id: `kerkrader-${date}`, date, churchIds };
	},

	startOrResumeGame(challenge: DailyChallenge, existing?: GameSession): GameSession {
		if (existing && isValidGameSession(existing, challenge)) return existing;
		return {
			challengeId: challenge.id,
			challengeDate: challenge.date,
			churchIds: [...challenge.churchIds],
			state: "guessing",
			roundIndex: 0,
			draftGuess: null,
			rounds: challenge.churchIds.map((churchId) => ({
				churchId,
				guess: null,
				result: null,
			})),
			totalScore: 0,
			startedAt: new Date().toISOString(),
			completedAt: null,
		};
	},

	getCurrentChurch(session: GameSession): ChurchPrompt | null {
		if (session.state === "completed") return null;
		const churchId = session.churchIds[session.roundIndex];
		const church = churchId === undefined ? undefined : churchById.get(churchId);
		return church ? { ...church.prompt } : null;
	},

	submitGuess(session: GameSession, coordinates: Coordinates): GameSession {
		if (session.state !== "guessing") {
			throw new Error("A guess can only be submitted once per round.");
		}
		if (!isCoordinates(coordinates)) {
			throw new RangeError("Guess coordinates must be valid latitude and longitude.");
		}

		const churchId = session.churchIds[session.roundIndex];
		const church = churchId === undefined ? undefined : churchById.get(churchId);
		if (!church) throw new Error("The current church is not available.");

		const rounds = session.rounds.map((round, index) =>
			index === session.roundIndex
				? {
						...round,
						guess: { coordinates: { ...coordinates }, submittedAt: new Date().toISOString() },
						result: createRoundResult(church, coordinates),
					}
				: round,
		);
		const result = rounds[session.roundIndex]?.result;

		if (!result) throw new Error("The submitted round result could not be created.");
		return {
			...session,
			state: "revealing",
			draftGuess: null,
			rounds,
			totalScore: session.totalScore + result.score,
		} satisfies GameSession;
	},

	getRevealResult(session: GameSession): RoundResult | null {
		if (session.state !== "revealing" && session.state !== "completed") return null;
		return session.rounds[session.roundIndex]?.result ?? null;
	},

	advanceToNextRound(session: GameSession): GameSession {
		if (session.state !== "revealing") {
			throw new Error("A round can only advance after its answer is revealed.");
		}
		if (session.roundIndex === session.rounds.length - 1) {
			return {
				...session,
				state: "completed",
				completedAt: new Date().toISOString(),
			} satisfies GameSession;
		}

		return {
			...session,
			state: "guessing",
			roundIndex: session.roundIndex + 1,
		};
	},

	getGameResult(session: GameSession): GameResult | null {
		if (session.state !== "completed") return null;
		const rounds = session.rounds.flatMap((round) => (round.result ? [round.result] : []));
		if (rounds.length !== session.rounds.length) return null;

		return {
			challengeDate: session.challengeDate,
			totalScore: rounds.reduce((total, round) => total + round.score, 0),
			maxScore: MAX_ROUND_SCORE * rounds.length,
			rounds,
		};
	},
} satisfies GameProvider;

export const MOCK_CHALLENGE_SIZE = BASE_CHURCH_IDS.length;
