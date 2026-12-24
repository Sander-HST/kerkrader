import { getAmsterdamDate } from "../game/dailyDate";
import { mockGameProvider } from "../game/mockProvider";
import { restoreGameSession } from "../game/session";
import type {
	Coordinates,
	ChurchPrompt,
	DailyChallenge,
	GameProvider,
	GameResult,
	GameSession,
	RoundResult,
} from "../game/models";

const STORAGE_KEY = "kerkrader.daily-game.v1";

export function useDailyGame(provider: GameProvider = mockGameProvider) {
	const session = useState<GameSession | null>("daily-game-session", () => null);
	const initialized = useState<boolean>("daily-game-initialized", () => false);
	const gameDate = useState<string | null>("daily-game-date", () => null);
	const notice = useState<string | null>("daily-game-notice", () => null);
	const submitting = useState<boolean>("daily-game-submitting", () => false);
	const challenge = useState<DailyChallenge | null>(
		"daily-game-challenge",
		() => null,
	);
	const currentPrompt = ref<ChurchPrompt | null>(null);
	const revealResult = ref<RoundResult | null>(null);
	const gameResult = ref<GameResult | null>(null);
	let rolloverTimer: number | undefined;

	async function refreshProviderViews(): Promise<void> {
		const activeSession = session.value;
		currentPrompt.value = null;
		revealResult.value = null;
		gameResult.value = null;
		if (!activeSession) return;
		try {
			if (activeSession.state !== "completed") {
				currentPrompt.value = await provider.getCurrentChurch(activeSession);
			}
			if (
				activeSession.state === "revealing" ||
				activeSession.state === "completed"
			) {
				revealResult.value = await provider.getRevealResult(activeSession);
			}
			if (activeSession.state === "completed") {
				gameResult.value = await provider.getGameResult(activeSession);
			}
		} catch (error) {
			console.error("De spelgegevens konden niet worden opgehaald.", error);
			notice.value =
				"De spelgegevens konden niet worden geladen. Probeer de pagina te verversen.";
		}
	}

	async function restoreForDate(date: string): Promise<void> {
		challenge.value = null;
		let dailyChallenge: DailyChallenge;
		try {
			dailyChallenge = await provider.getDailyChallenge(date);
		} catch (error) {
			console.error("De dagelijkse uitdaging kon niet worden opgehaald.", error);
			initialized.value = false;
			notice.value =
				"De uitdaging laden is niet gelukt. Controleer je verbinding en probeer opnieuw.";
			return;
		}

		challenge.value = dailyChallenge;
		try {
			const restored = restoreGameSession(
				window.localStorage,
				STORAGE_KEY,
				date,
				dailyChallenge,
			);
			session.value = restored.session;
			if (restored.reason === "stale") {
				notice.value = "Er staat een nieuwe uitdaging voor vandaag klaar.";
			} else if (restored.reason === "invalid") {
				notice.value =
					"De opgeslagen voortgang was ongeldig en is veilig opnieuw gestart.";
			}
		} catch (error) {
			console.error("De lokale spelvoortgang kon niet worden gelezen.", error);
			session.value = null;
			notice.value =
				"Opslaan is niet beschikbaar. Je kunt spelen, maar verversen wist je voortgang.";
		}
		gameDate.value = date;
		initialized.value = true;
		await refreshProviderViews();
	}

	async function ensureToday(): Promise<void> {
		const today = getAmsterdamDate();
		if (!initialized.value || gameDate.value !== today || !challenge.value) {
			await restoreForDate(today);
		}
	}

	function saveSession(): void {
		if (!session.value) return;
		try {
			window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session.value));
		} catch (error) {
			console.error("De lokale spelvoortgang kon niet worden opgeslagen.", error);
			notice.value =
				"Opslaan is niet beschikbaar. Je kunt spelen, maar verversen wist je voortgang.";
		}
	}

	async function startGame(): Promise<void> {
		await ensureToday();
		if (!challenge.value) return;
		try {
			session.value = await provider.startOrResumeGame(
				challenge.value,
				session.value ?? undefined,
			);
			notice.value = null;
			saveSession();
			await refreshProviderViews();
		} catch (error) {
			console.error("De uitdaging kon niet worden gestart.", error);
			notice.value = "De uitdaging starten is niet gelukt. Probeer het opnieuw.";
		}
	}

	function selectGuess(coordinates: Coordinates): void {
		if (getAmsterdamDate() !== gameDate.value) {
			void ensureToday();
			return;
		}
		if (!session.value || session.value.state !== "guessing") return;
		if (
			!Number.isFinite(coordinates.lat) ||
			!Number.isFinite(coordinates.lng) ||
			coordinates.lat < -90 ||
			coordinates.lat > 90 ||
			coordinates.lng < -180 ||
			coordinates.lng > 180
		) {
			return;
		}
		session.value = { ...session.value, draftGuess: { ...coordinates } };
		saveSession();
	}

	async function confirmGuess(coordinates: Coordinates): Promise<void> {
		await ensureToday();
		if (!session.value || session.value.state !== "guessing" || submitting.value) {
			return;
		}

		submitting.value = true;
		try {
			session.value = await provider.submitGuess(session.value, coordinates);
			saveSession();
			await refreshProviderViews();
		} catch (error) {
			console.error("De gok kon niet worden bevestigd.", error);
			notice.value = "Je gok bevestigen is niet gelukt. Probeer het opnieuw.";
		} finally {
			submitting.value = false;
		}
	}

	async function continueGame(): Promise<void> {
		await ensureToday();
		if (!session.value || session.value.state !== "revealing") return;
		try {
			session.value = await provider.advanceToNextRound(session.value);
			saveSession();
			await refreshProviderViews();
		} catch (error) {
			console.error("De volgende kerk kon niet worden geopend.", error);
			notice.value = "Doorgaan naar de volgende kerk is niet gelukt.";
		}
	}

	onMounted(() => {
		void ensureToday().then(refreshProviderViews);
		rolloverTimer = window.setInterval(() => {
			void ensureToday();
		}, 30_000);
	});
	onUnmounted(() => {
		if (rolloverTimer !== undefined) window.clearInterval(rolloverTimer);
	});

	return {
		challenge,
		initialized,
		session,
		notice,
		submitting,
		currentPrompt,
		revealResult,
		gameResult,
		startGame,
		selectGuess,
		confirmGuess,
		continueGame,
	};
}
