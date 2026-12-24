import type { ChurchPrompt, Coordinates, DailyChallenge, GameProvider, GameResult, GameSession, RoundResult } from "./models";

interface GameView {
	session: GameSession;
	prompt: ChurchPrompt | null;
}

export const apiGameProvider: GameProvider = {
	getDailyChallenge(): Promise<DailyChallenge> {
		return $fetch("/api/daily");
	},
	async restoreGame(): Promise<GameSession | null> {
		try {
			return (await $fetch<GameView>("/api/game")).session;
		} catch (error) {
			if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 401) return null;
			throw error;
		}
	},
	startOrResumeGame(): Promise<GameSession> {
		return $fetch("/api/game/start", { method: "POST" });
	},
	async getCurrentChurch(): Promise<ChurchPrompt | null> {
		return (await $fetch<GameView>("/api/game")).prompt;
	},
	submitGuess(session: GameSession, coordinates: Coordinates): Promise<GameSession> {
		return $fetch("/api/game/guess", { method: "POST", body: { roundIndex: session.roundIndex, coordinates } });
	},
	getRevealResult(session: GameSession): RoundResult | null {
		return session.rounds[session.roundIndex]?.result ?? null;
	},
	advanceToNextRound(session: GameSession): Promise<GameSession> {
		return $fetch("/api/game/next", { method: "POST", body: { roundIndex: session.roundIndex } });
	},
	getGameResult(): Promise<GameResult> {
		return $fetch("/api/game/result");
	},
};
