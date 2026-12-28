export interface Coordinates {
	lat: number;
	lng: number;
}

export interface PublicChurchSnapshot {
	id: string;
	name: string;
	location: string;
	coordinates: Coordinates;
	clue: string;
	historicalDescription: string;
	mediaKey: ChurchMediaObjectKey;
}

export function projectPublicChurchSnapshot(church: {
	id: string;
	name: string;
	location: string;
	coordinates: Coordinates;
	clue: string;
	historicalDescription: string;
	mediaKey: ChurchMediaObjectKey;
}): PublicChurchSnapshot {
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

export type ResearchVerificationStatus = "verified" | "unverified" | "conflicting";

export type OsmElementType = "node" | "way" | "relation";

export interface NormalizedOsmReference {
	elementType: OsmElementType;
	elementId: string;
}

export interface ResearchFieldProvenance {
	sourceId: string;
	retrievedAt: string;
	verifiedAt: string | null;
	note: string | null;
}

export type ResearchFieldName =
	| "name"
	| "place"
	| "country"
	| "address"
	| "coordinates"
	| "clue"
	| "historicalDescription"
	| "osm"
	| "wikidata"
	| "rijksmonument";

export interface VerifiableResearchValue<T> {
	value: T;
	verificationStatus: ResearchVerificationStatus;
	provenance?: ResearchFieldProvenance[];
}

export type ResearchSourceKind = "osm" | "wikidata" | "rijksmonument" | "other";

export interface ChurchResearchSource {
	id: string;
	kind: ResearchSourceKind;
	url: string;
	title: string | null;
	attribution: string | null;
	license: string | null;
	retrievedAt: string;
}

export interface ChurchResearchMetadata {
	verificationStatus: ResearchVerificationStatus;
	osm: VerifiableResearchValue<NormalizedOsmReference> | null;
	wikidataQid: VerifiableResearchValue<string> | null;
	rijksmonumentId: VerifiableResearchValue<string> | null;
	sources: ChurchResearchSource[];
	retrievedAt: string | null;
	verifiedAt: string | null;
	fieldProvenance?: {
		name?: ResearchFieldProvenance[];
		place?: ResearchFieldProvenance[];
		country?: ResearchFieldProvenance[];
		address?: ResearchFieldProvenance[];
		coordinates?: ResearchFieldProvenance[];
		clue?: ResearchFieldProvenance[];
		historicalDescription?: ResearchFieldProvenance[];
		osm?: ResearchFieldProvenance[];
		wikidata?: ResearchFieldProvenance[];
		rijksmonument?: ResearchFieldProvenance[];
	};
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
