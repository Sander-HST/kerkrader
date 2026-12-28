import { getAmsterdamDate } from "../game/dailyDate";
import { apiGameProvider } from "../game/apiProvider";
import type { Coordinates, ChurchPrompt, DailyChallenge, GameProvider, GameResult, GameSession, RoundResult } from "../game/models";

const DRAFT_KEY = "kerkrader.daily-draft.v2";
const LEGACY_SESSION_KEY = "kerkrader.daily-game.v1";

export function clearLocalGameDraft(): void {
	window.localStorage.removeItem(DRAFT_KEY);
	window.localStorage.removeItem(LEGACY_SESSION_KEY);
}

function statusCode(error: unknown): number | undefined {
	return error && typeof error === "object" && "statusCode" in error &&
		typeof error.statusCode === "number" ? error.statusCode : undefined;
}

export function useDailyGame(provider: GameProvider = apiGameProvider) {
	const session = useState<GameSession | null>("daily-game-session", () => null);
	const initialized = useState<boolean>("daily-game-initialized", () => false);
	const gameDate = useState<string | null>("daily-game-date", () => null);
	const notice = useState<string | null>("daily-game-notice", () => null);
	const submitting = useState<boolean>("daily-game-submitting", () => false);
	const recoveryRequired = useState<boolean>("daily-game-recovery-required", () => false);
	const challenge = useState<DailyChallenge | null>("daily-game-challenge", () => null);
	const currentPrompt = useState<ChurchPrompt | null>("daily-game-prompt", () => null);
	const revealResult = useState<RoundResult | null>("daily-game-reveal", () => null);
	const gameResult = useState<GameResult | null>("daily-game-result", () => null);
	let rolloverTimer: number | undefined;
	let initializing: Promise<void> | undefined;
	let sessionExpired = false;

	function saveDraft(): void {
		try {
			const active = session.value;
			if (active?.state === "guessing" && active.draftGuess) {
				window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
					date: active.challengeDate, roundIndex: active.roundIndex, coordinates: active.draftGuess,
				}));
			} else {
				window.localStorage.removeItem(DRAFT_KEY);
			}
		} catch (error) {
			console.error("De marker kon niet lokaal worden opgeslagen.", error);
			notice.value = "Je marker kan na verversen verloren gaan.";
		}
	}

	function restoreDraft(active: GameSession): GameSession {
		try {
			const raw = window.localStorage.getItem(DRAFT_KEY);
			if (!raw || active.state !== "guessing") return active;
			const draft: unknown = JSON.parse(raw);
			if (!draft || typeof draft !== "object" || !("date" in draft) || !("roundIndex" in draft) ||
				!("coordinates" in draft) || draft.date !== active.challengeDate || draft.roundIndex !== active.roundIndex ||
				!draft.coordinates || typeof draft.coordinates !== "object" ||
				!("lat" in draft.coordinates) || !("lng" in draft.coordinates)) {
				window.localStorage.removeItem(DRAFT_KEY);
				return active;
			}
			const { lat, lng } = draft.coordinates;
			if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) ||
				lat < -90 || lat > 90 || lng < -180 || lng > 180) {
				window.localStorage.removeItem(DRAFT_KEY);
				return active;
			}
			return { ...active, draftGuess: { lat, lng } };
		} catch (error) {
			console.error("De lokale marker kon niet worden gelezen.", error);
			notice.value = "De opgeslagen marker kon niet worden hersteld.";
			try {
				window.localStorage.removeItem(DRAFT_KEY);
			} catch {
				// Storage may be unavailable.
			}
			return active;
		}
	}

	async function refreshProviderViews(): Promise<void> {
		const active = session.value;
		if (!active) {
			currentPrompt.value = null;
			revealResult.value = null;
			gameResult.value = null;
			return;
		}
		if (active.state === "guessing") revealResult.value = null;
		const prompt = active.state !== "completed" ? await provider.getCurrentChurch(active) : null;
		const reveal = active.state !== "guessing" ? await provider.getRevealResult(active) : null;
		const result = active.state === "completed" ? await provider.getGameResult(active) : null;
		currentPrompt.value = prompt;
		revealResult.value = reveal;
		gameResult.value = result;
	}

	async function restoreForDate(date: string): Promise<void> {
		initialized.value = false;
		if (gameDate.value && gameDate.value !== date) {
			session.value = null;
			challenge.value = null;
			currentPrompt.value = null;
			revealResult.value = null;
			gameResult.value = null;
			saveDraft();
		}
		try {
			window.localStorage.removeItem(LEGACY_SESSION_KEY);
		} catch (error) {
			console.error("De oude demo-voortgang kon niet worden verwijderd.", error);
			notice.value = "De oude demo-voortgang kon niet worden verwijderd.";
		}
		try {
			challenge.value = await provider.getDailyChallenge(date);
			let restored: GameSession | null;
			try {
				restored = await provider.restoreGame();
			} catch (error) {
				if (!error || typeof error !== "object" || !("statusCode" in error) || error.statusCode !== 410) throw error;
				restored = null;
				sessionExpired = true;
				try {
					window.localStorage.removeItem(DRAFT_KEY);
				} catch (storageError) {
					console.error("De verlopen marker kon niet worden verwijderd.", storageError);
				}
				notice.value = "Je sessie is verlopen. Start de uitdaging opnieuw.";
			}
			session.value = restored ? restoreDraft(restored) : null;
			if (!restored || restored.state !== "guessing") saveDraft();
			gameDate.value = challenge.value.date;
			await refreshProviderViews();
			initialized.value = true;
			recoveryRequired.value = false;
		} catch (error) {
			console.error("De uitdaging kon niet worden geladen.", error);
			if (session.value) recoveryRequired.value = true;
			notice.value = statusCode(error) === 503
				? "De uitdaging is tijdelijk niet beschikbaar. Probeer het later opnieuw."
				: "De uitdaging laden is niet gelukt. Controleer je verbinding en probeer opnieuw.";
		}
	}

	async function ensureToday(): Promise<void> {
		const today = getAmsterdamDate();
		if (initialized.value && gameDate.value === today && challenge.value) return;
		if (!initializing) initializing = restoreForDate(today).finally(() => { initializing = undefined; });
		await initializing;
	}

	async function retry(): Promise<void> {
		if (submitting.value) return;
		submitting.value = true;
		try {
			initialized.value = false;
			notice.value = null;
			await ensureToday();
		} finally {
			submitting.value = false;
		}
	}

	async function recover(error: unknown, message: string): Promise<void> {
		console.error(message, error);
		recoveryRequired.value = true;
		notice.value = statusCode(error) === 503
			? "De uitdaging is tijdelijk niet beschikbaar. Probeer het later opnieuw."
			: message;
		try {
			const restored = await provider.restoreGame();
			session.value = restored ? restoreDraft(restored) : null;
			if (!restored || restored.state !== "guessing") saveDraft();
			await refreshProviderViews();
			if (!restored && statusCode(error) !== 503) notice.value = "Je sessie is verlopen. Start de uitdaging opnieuw.";
			else if (restored && restored.state !== "guessing") notice.value = "Je voortgang is hersteld.";
			recoveryRequired.value = false;
		} catch (restoreError) {
			if (restoreError && typeof restoreError === "object" && "statusCode" in restoreError && restoreError.statusCode === 410) {
				session.value = null;
				sessionExpired = true;
				saveDraft();
				await refreshProviderViews();
				if (statusCode(error) !== 503) notice.value = "Je sessie is verlopen. Start de uitdaging opnieuw.";
				recoveryRequired.value = false;
			} else {
				console.error("De spelvoortgang kon niet worden hersteld.", restoreError);
				notice.value = "Je voortgang kon niet worden gecontroleerd. Probeer opnieuw voordat je verder speelt.";
			}
		}
	}

	async function startGame(): Promise<void> {
		if (submitting.value || recoveryRequired.value) return;
		submitting.value = true;
		try {
			await ensureToday();
			if (!challenge.value || !initialized.value) return;
			if (session.value) return;
			const started = await provider.startOrResumeGame(challenge.value);
			if (gameDate.value !== getAmsterdamDate()) {
				await ensureToday();
				return;
			}
			session.value = restoreDraft(started);
			notice.value = sessionExpired ? "Je sessie was verlopen. Je begint een nieuwe uitdaging." : null;
			sessionExpired = false;
			await refreshProviderViews();
		} catch (error) {
			await recover(error, "De uitdaging starten is niet gelukt. Probeer het opnieuw.");
		} finally {
			submitting.value = false;
		}
	}

	function selectGuess(coordinates: Coordinates | null): void {
		if (submitting.value || recoveryRequired.value) return;
		if (getAmsterdamDate() !== gameDate.value) { void ensureToday(); return; }
		if (!session.value || session.value.state !== "guessing") return;
		if (coordinates && (!Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lng) ||
			coordinates.lat < -90 || coordinates.lat > 90 || coordinates.lng < -180 || coordinates.lng > 180)) return;
		session.value = {
			...session.value,
			draftGuess: coordinates ? { ...coordinates } : null,
		};
		saveDraft();
	}

	async function confirmGuess(coordinates: Coordinates): Promise<void> {
		if (submitting.value || recoveryRequired.value) return;
		submitting.value = true;
		try {
			await ensureToday();
			if (!initialized.value || gameDate.value !== getAmsterdamDate() || !session.value || session.value.state !== "guessing") return;
			const submitted = await provider.submitGuess(session.value, coordinates);
			if (gameDate.value !== getAmsterdamDate()) {
				await ensureToday();
				return;
			}
			revealResult.value = null;
			session.value = submitted;
			saveDraft();
			notice.value = null;
			await refreshProviderViews();
		} catch (error) {
			await recover(error, "Je gok bevestigen is niet gelukt. Probeer het opnieuw.");
		} finally {
			submitting.value = false;
		}
	}

	async function continueGame(): Promise<void> {
		if (submitting.value || recoveryRequired.value) return;
		submitting.value = true;
		try {
			await ensureToday();
			if (!initialized.value || gameDate.value !== getAmsterdamDate() || !session.value || session.value.state !== "revealing") return;
			const advanced = await provider.advanceToNextRound(session.value);
			if (gameDate.value !== getAmsterdamDate()) {
				await ensureToday();
				return;
			}
			session.value = advanced;
			saveDraft();
			notice.value = null;
			await refreshProviderViews();
		} catch (error) {
			await recover(error, "Doorgaan naar de volgende kerk is niet gelukt.");
		} finally {
			submitting.value = false;
		}
	}

	onMounted(() => {
		void ensureToday();
		rolloverTimer = window.setInterval(() => { if (!submitting.value) void ensureToday(); }, 30_000);
	});
	onUnmounted(() => { if (rolloverTimer !== undefined) window.clearInterval(rolloverTimer); });
	return { challenge, initialized, session, notice, submitting, recoveryRequired, currentPrompt, revealResult, gameResult, startGame, selectGuess, confirmGuess, continueGame, retry };
}
