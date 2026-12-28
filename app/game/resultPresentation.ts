import type { GameResult, GameSession, RoundResult, Coordinates } from "./models";

export interface CompletedRound {
	result: RoundResult;
	guess: Coordinates;
}

export function completedRounds(result: GameResult | null, session: GameSession | null): CompletedRound[] {
	if (!result || !session || session.state !== "completed" ||
		result.challengeDate !== session.challengeDate || result.rounds.length !== session.rounds.length) return [];
	const rounds: CompletedRound[] = [];
	for (const [index, round] of result.rounds.entries()) {
		const saved = session.rounds[index];
		if (!saved?.guess || saved.churchId !== round.churchId) return [];
		rounds.push({ result: round, guess: saved.guess.coordinates });
	}
	return rounds;
}

export function resultStatistics(rounds: RoundResult[]): { meanDistance: number; bestIndex: number } | null {
	if (!rounds.length) return null;
	let bestIndex = 0;
	let distance = 0;
	rounds.forEach((round, index) => {
		distance += round.distanceKm;
		const best = rounds[bestIndex]!;
		if (round.score > best.score || (round.score === best.score && round.distanceKm < best.distanceKm)) bestIndex = index;
	});
	return { meanDistance: distance / rounds.length, bestIndex };
}

export function createShareText(result: GameResult): string {
	const indicators = result.rounds.map((round, index) => {
		const mark = round.score >= 800 ? "🟩" : round.score >= 400 ? "🟨" : "🟧";
		return `Kerk ${index + 1}: ${mark}`;
	}).join("\n");
	return `Kerkrader.nl · ${result.challengeDate}\n${result.totalScore.toLocaleString("nl-NL")} / ${result.maxScore.toLocaleString("nl-NL")} punten\n${indicators}\n\nSpeel mee: https://kerkrader.nl`;
}
