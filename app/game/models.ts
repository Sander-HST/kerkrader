export interface Coordinates {
	lat: number;
	lng: number;
}

export interface DailyChallenge {
	id: string;
	date: string;
	churchIds: string[];
}

export type ChurchMediaObjectKey =
	`media/churches/${string}/${"original.webp" | "thumbnail.webp"}`;

export interface ChurchPrompt {
	id: string;
	mediaKey: ChurchMediaObjectKey;
	clue: string;
}

export interface Guess {
	coordinates: Coordinates;
	submittedAt: string;
}

export interface RoundResult {
	churchId: string;
	churchName: string;
	location: string;
	correctCoordinates: Coordinates;
	distanceKm: number;
	score: number;
	historicalDescription: string;
}

export interface GameRound {
	churchId: string;
	guess: Guess | null;
	result: RoundResult | null;
}

export type GameState = "not-started" | "guessing" | "revealing" | "completed";
export type ActiveGameState = Exclude<GameState, "not-started">;

export interface GameSession {
	challengeId: string;
	challengeDate: string;
	churchIds: string[];
	state: ActiveGameState;
	roundIndex: number;
	draftGuess: Coordinates | null;
	rounds: GameRound[];
	totalScore: number;
	startedAt: string;
	completedAt: string | null;
}

export interface GameResult {
	challengeDate: string;
	totalScore: number;
	maxScore: number;
	rounds: RoundResult[];
}

export type ProviderResponse<T> = T | Promise<T>;

export interface GameProvider {
	getDailyChallenge(date: string): ProviderResponse<DailyChallenge>;
	restoreGame(): ProviderResponse<GameSession | null>;
	startOrResumeGame(
		challenge: DailyChallenge,
		existing?: GameSession,
	): ProviderResponse<GameSession>;
	getCurrentChurch(session: GameSession): ProviderResponse<ChurchPrompt | null>;
	submitGuess(
		session: GameSession,
		guess: Coordinates,
	): ProviderResponse<GameSession>;
	getRevealResult(
		session: GameSession,
	): ProviderResponse<RoundResult | null>;
	advanceToNextRound(session: GameSession): ProviderResponse<GameSession>;
	getGameResult(session: GameSession): ProviderResponse<GameResult | null>;
}
