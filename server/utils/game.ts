import { randomBytes } from "node:crypto";
import type { H3Event } from "h3";
import { getAmsterdamDate } from "../../app/game/dailyDate";
import { distanceInKm, MAX_ROUND_SCORE, scoreForDistance } from "../../app/game/geometry";
import type { ChurchPrompt, Coordinates, DailyChallenge, GameResult, GameSession } from "../../app/game/models";
import { getChallenge } from "../repositories/challenges";
import { getActiveChurches, getChurchById } from "../repositories/churches";
import { createGame, getGame, updateGame, type ChurchSnapshot, type StoredGame } from "../repositories/game-sessions";
import { publishedChurchSnapshots } from "./challenge-management";

const COOKIE = "kerkrader_session";
const SESSION_SECONDS = 2 * 24 * 60 * 60;

export function clearGameCookie(event: H3Event): void {
	deleteCookie(event, COOKIE, { path: "/" });
}

function gameChurchSnapshot(church: ChurchSnapshot): ChurchSnapshot {
	return {
		id: church.id,
		name: church.name,
		location: church.location,
		coordinates: church.coordinates,
		clue: church.clue,
		historicalDescription: church.historicalDescription,
		mediaKey: church.mediaKey,
	};
}

function prompt(church: Pick<ChurchSnapshot, "clue" | "mediaKey">, index: number): ChurchPrompt {
	return { id: `round-${index + 1}`, clue: church.clue, mediaKey: church.mediaKey };
}

export async function daily(event: H3Event): Promise<{ challenge: DailyChallenge; churches: ChurchSnapshot[]; prompts: ChurchPrompt[] }> {
	const date = getAmsterdamDate();
	const storedChallenge = await getChallenge(date, event);
	if (storedChallenge?.status === "published") {
		const churches = publishedChurchSnapshots(storedChallenge);
		const prompts = churches.map(prompt);
		return {
			challenge: { id: `kerkrader-${date}`, date, churchIds: prompts.map((item) => item.id) },
			churches,
			prompts,
		};
	}
	const churches = (await getActiveChurches(event)).sort((a, b) => a.id.localeCompare(b.id, "en"));
	if (churches.length < 5) {
		throw createError({ statusCode: 503, statusMessage: "Er zijn nog niet genoeg beschikbare kerken voor deze uitdaging. Neem contact op met de beheerder." });
	}
	const [year, month, day] = date.split("-").map(Number);
	const offset = Math.floor(Date.UTC(year!, month! - 1, day!) / 86_400_000) % churches.length;
	const selected = [...churches.slice(offset), ...churches.slice(0, offset)]
		.slice(0, 5)
		.map(gameChurchSnapshot);
	const prompts = selected.map(prompt);
	return { challenge: { id: `kerkrader-${date}`, date, churchIds: prompts.map((item) => item.id) }, churches: selected, prompts };
}

function cookieOptions(event: H3Event) {
	return { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production" || getRequestURL(event).protocol === "https:", path: "/", maxAge: SESSION_SECONDS };
}

export async function currentGame(event: H3Event): Promise<StoredGame> {
	const id = getCookie(event, COOKIE);
	if (!id || !/^[a-f0-9]{64}$/.test(id)) throw createError({ statusCode: 401, statusMessage: "Session missing or invalid." });
	const game = await getGame(id, event);
	if (!game || game.expiresAt <= Math.floor(Date.now() / 1000) || game.session.challengeDate !== getAmsterdamDate()) {
		clearGameCookie(event);
		throw createError({ statusCode: 410, statusMessage: "Session expired." });
	}
	if (!game.churchSnapshot) {
		const snapshot = await Promise.all(
			game.churchIds.map((churchId) => getChurchById(churchId, event)),
		);
		if (snapshot.some((church) => !church)) {
			throw createError({ statusCode: 503, statusMessage: "Church unavailable." });
		}
		game.churchSnapshot = snapshot.map((church) => gameChurchSnapshot(church!));
		await updateGame(game, event);
		game.version++;
	}
	return game;
}

export async function startGame(event: H3Event): Promise<GameSession> {
	const id = getCookie(event, COOKIE);
	if (id && /^[a-f0-9]{64}$/.test(id)) {
		const game = await getGame(id, event);
		if (game && game.expiresAt > Math.floor(Date.now() / 1000) && game.session.challengeDate === getAmsterdamDate()) return game.session;
	}
	const { challenge, churches } = await daily(event);
	const session: GameSession = {
		challengeId: challenge.id, challengeDate: challenge.date, churchIds: challenge.churchIds,
		state: "guessing", roundIndex: 0, draftGuess: null,
		rounds: challenge.churchIds.map((churchId) => ({ churchId, guess: null, result: null })),
		totalScore: 0, startedAt: new Date().toISOString(), completedAt: null,
	};
	const game: StoredGame = {
		id: randomBytes(32).toString("hex"), version: 0,
		expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
		churchIds: churches.map((church) => church.id),
		churchSnapshot: churches.map(gameChurchSnapshot),
		session,
	};
	await createGame(game, event);
	setCookie(event, COOKIE, game.id, cookieOptions(event));
	return session;
}

export async function currentPrompt(game: StoredGame, event: H3Event): Promise<ChurchPrompt | null> {
	if (game.session.state === "completed") return null;
	const id = game.churchIds[game.session.roundIndex];
	const church = id
		? game.churchSnapshot?.find((item) => item.id === id) ?? await getChurchById(id, event)
		: undefined;
	if (!church) throw createError({ statusCode: 503, statusMessage: "Church unavailable." });
	return prompt(church, game.session.roundIndex);
}

function requireRound(game: StoredGame, index: unknown, state: GameSession["state"]): void {
	if (!Number.isInteger(index) || index !== game.session.roundIndex || game.session.state !== state) {
		throw createError({ statusCode: 409, statusMessage: "Invalid round transition." });
	}
}

export async function submitGuess(event: H3Event, body: unknown): Promise<GameSession> {
	const game = await currentGame(event);
	if (!body || typeof body !== "object" || !("coordinates" in body) || !("roundIndex" in body)) {
		throw createError({ statusCode: 400, statusMessage: "Coordinates and round index are required." });
	}
	requireRound(game, body.roundIndex, "guessing");
	const coordinates = body.coordinates as Coordinates | null;
	if (!coordinates || typeof coordinates.lat !== "number" || typeof coordinates.lng !== "number" ||
		!Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lng) ||
		coordinates.lat < -90 || coordinates.lat > 90 || coordinates.lng < -180 || coordinates.lng > 180) {
		throw createError({ statusCode: 400, statusMessage: "Invalid coordinates." });
	}
	const id = game.churchIds[game.session.roundIndex];
	const church = id
		? game.churchSnapshot?.find((item) => item.id === id) ?? await getChurchById(id, event)
		: undefined;
	if (!church) throw createError({ statusCode: 503, statusMessage: "Church unavailable." });
	const distanceKm = distanceInKm(coordinates, church.coordinates);
	const score = scoreForDistance(distanceKm);
	const round = game.session.rounds[game.session.roundIndex]!;
	round.guess = { coordinates: { lat: coordinates.lat, lng: coordinates.lng }, submittedAt: new Date().toISOString() };
	round.result = {
		churchId: round.churchId, churchName: church.name, location: church.location,
		correctCoordinates: church.coordinates, distanceKm, score, historicalDescription: church.historicalDescription,
	};
	game.session.state = "revealing";
	game.session.totalScore += score;
	await updateGame(game, event);
	return game.session;
}

export async function nextRound(event: H3Event, body: unknown): Promise<GameSession> {
	const game = await currentGame(event);
	if (!body || typeof body !== "object" || !("roundIndex" in body)) throw createError({ statusCode: 400, statusMessage: "Round index required." });
	requireRound(game, body.roundIndex, "revealing");
	if (game.session.roundIndex === game.session.rounds.length - 1) {
		game.session.state = "completed";
		game.session.completedAt = new Date().toISOString();
	} else {
		game.session.state = "guessing";
		game.session.roundIndex++;
	}
	await updateGame(game, event);
	return game.session;
}

export function result(session: GameSession): GameResult {
	if (session.state !== "completed") throw createError({ statusCode: 409, statusMessage: "Game is not complete." });
	const rounds = session.rounds.flatMap((round) => round.result ? [round.result] : []);
	if (rounds.length !== session.rounds.length) throw createError({ statusCode: 500, statusMessage: "Game results incomplete." });
	return { challengeDate: session.challengeDate, totalScore: session.totalScore, maxScore: MAX_ROUND_SCORE * rounds.length, rounds };
}
