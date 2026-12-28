<template>
	<div class="site-shell game-page">
		<header class="site-header">
			<NuxtLink class="brand" to="/" aria-label="Kerkrader.nl, startpagina">
				<span class="brand__mark" aria-hidden="true">K</span>
				<span>Kerkrader<span class="brand__dot">.</span>nl</span>
			</NuxtLink>
			<NuxtLink class="text-link" to="/">Stoppen en terug</NuxtLink>
		</header>

		<main class="game-main">
			<p v-if="notice" class="notice" role="status">{{ notice }}</p>
			<button v-if="recoveryRequired" class="button button--secondary" type="button" :disabled="submitting" @click="retry">
				{{ submitting ? "Voortgang controleren…" : "Controleer je voortgang opnieuw" }}
			</button>
			<template v-if="session && currentPrompt">
				<GameProgress
					:current="session.roundIndex + 1"
					:score="session.totalScore"
					:state="session.state"
				/>

				<div class="game-heading">
					<div>
						<p class="eyebrow">
							{{ session.state === "revealing" ? "De onthulling" : "Jouw volgende aanwijzing" }}
						</p>
						<h1>{{ session.state === "revealing" ? "Hoe dichtbij zat je?" : "Waar staat deze kerk?" }}</h1>
					</div>
					<p class="game-heading__round">
						Kerk <strong>{{ session.roundIndex + 1 }}</strong> van
						{{ challenge?.churchIds.length ?? 5 }}
					</p>
				</div>

				<div class="game-layout" :class="{ 'game-layout--map-expanded': mapExpanded }">
					<section v-show="!mapExpanded" class="game-clue panel">
						<ChurchPhoto :media-key="currentPrompt.mediaKey" />
						<div class="game-clue__body">
							<p class="eyebrow">Aanwijzing</p>
							<p class="game-clue__text">{{ currentPrompt.clue }}</p>
							<p class="game-clue__tip">
								{{ session.state === "revealing" ? "Goed gekeken! Dit is de plek die je zocht." : "Geen architectendiploma nodig. Volg je gevoel en zet een pin." }}
							</p>
						</div>
					</section>

					<section class="game-map-panel panel" aria-label="Kaart en antwoord">
						<div class="game-map-toolbar">
							<button
								class="button button--secondary"
								type="button"
								:aria-pressed="mapExpanded"
								@click="mapExpanded = !mapExpanded"
							>
								{{ mapExpanded ? "Verklein kaart" : "Vergroot kaart" }}
							</button>
						</div>
						<GameMap
							:guess="selectedGuess"
							:result="revealResult"
							:reveal="session.state === 'revealing'"
							:allow-guess="session.state === 'guessing' && initialized && !submitting && !recoveryRequired"
							:animate-reveal="freshReveal"
							@guess="updateSelectedGuess"
						/>

						<p class="sr-only" role="status">{{ resultAnnouncement }}</p>
						<div v-if="revealResult && session.state === 'revealing'" class="reveal-card">
							<div class="reveal-card__heading">
								<div>
									<p class="eyebrow">Je zocht naar</p>
									<h2>{{ revealResult.churchName }}</h2>
									<p>{{ revealResult.location }}</p>
								</div>
								<div class="round-points" aria-hidden="true">
									<strong>+{{ displayedScore.toLocaleString("nl-NL") }}</strong>
									<span>punten</span>
								</div>
							</div>
							<p class="reveal-card__distance">
								<span aria-hidden="true">↗</span>
								{{ distanceLabel }} tussen jouw gok en de kerk
							</p>
							<p class="reveal-card__feedback">{{ revealFeedback(revealResult.distanceKm) }}</p>
							<p class="reveal-card__description">{{ revealResult.historicalDescription }}</p>
						</div>

						<div class="game-action">
							<p v-if="session.state === 'guessing'" class="game-action__hint">
								{{ selectedGuess ? "Marker geplaatst. Je kunt hem nog verzetten." : "Plaats eerst je gok op de kaart." }}
							</p>
							<button
								v-if="session.state === 'guessing'"
								class="button button--primary"
								type="button"
								:disabled="!selectedGuess || !initialized || submitting || recoveryRequired"
								@click="submitGuess"
							>
								{{ submitting ? "Je gok wordt vastgelegd…" : "Bevestig je gok" }}
							</button>
							<button
								v-else
								class="button button--primary"
								type="button"
								:disabled="!initialized || submitting || recoveryRequired || !revealResult"
								@click="advance"
							>
								{{ isLastRound ? "Bekijk je resultaat" : "Volgende kerk" }}
								<span aria-hidden="true">→</span>
							</button>
						</div>
					</section>
				</div>
			</template>
			<div v-else class="loading-panel panel" role="status">
				<p v-if="notice">{{ notice }}</p>
				<p v-else-if="initialized && !session">Er staat een uitdaging voor je klaar.</p>
				<p v-else>Je uitdaging wordt klaargezet…</p>
				<button v-if="!initialized && notice && !recoveryRequired" class="button button--primary" type="button" :disabled="submitting" @click="retry">Probeer opnieuw</button>
				<button v-else-if="initialized && !session && !recoveryRequired" class="button button--primary" type="button" :disabled="submitting" @click="startGame">Start de uitdaging</button>
			</div>
		</main>
	</div>
</template>

<script setup lang="ts">
import type { Coordinates } from "../game/models";
import { formatRevealDistance, revealFeedback } from "../game/revealPresentation";

const {
	challenge,
	initialized,
	session,
	notice,
	submitting,
	recoveryRequired,
	currentPrompt,
	revealResult,
	startGame,
	selectGuess,
	confirmGuess,
	continueGame,
	retry,
} = useDailyGame();
const selectedGuess = ref<Coordinates | null>(null);
const mapExpanded = ref(false);
const freshReveal = ref(false);
const displayedScore = ref(0);
let scoreFrame: number | undefined;

watch(
	() => [session.value?.roundIndex, session.value?.state, session.value?.draftGuess, session.value?.rounds[session.value.roundIndex]?.guess],
	() => {
		const activeSession = session.value;
		selectedGuess.value = activeSession
			? activeSession.state === "guessing"
				? activeSession.draftGuess
				: activeSession.rounds[activeSession.roundIndex]?.guess?.coordinates ?? null
			: null;
	},
	{ immediate: true },
);

const isLastRound = computed(
	() =>
		Boolean(
			session.value &&
				challenge.value &&
				session.value.roundIndex === challenge.value.churchIds.length - 1,
		),
);
const distanceLabel = computed(() => revealResult.value ? formatRevealDistance(revealResult.value.distanceKm) : "");
const resultAnnouncement = computed(() => {
	const result = revealResult.value;
	if (!result || session.value?.state !== "revealing") return "";
	return `${result.churchName}, ${result.location}. ${distanceLabel.value} tussen jouw gok en de kerk. ${result.score.toLocaleString("nl-NL")} punten. ${revealFeedback(result.distanceKm)}`;
});

watch(
	() => [session.value?.state, revealResult.value?.score] as const,
	([state, score]) => {
		if (scoreFrame !== undefined) cancelAnimationFrame(scoreFrame);
		scoreFrame = undefined;
		if (state !== "revealing" || score === undefined) {
			displayedScore.value = 0;
			return;
		}
		if (!freshReveal.value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			displayedScore.value = score;
			return;
		}
		const start = performance.now();
		const animate = (now: number) => {
			const progress = Math.min((now - start) / 900, 1);
			displayedScore.value = Math.round(score * (1 - (1 - progress) ** 3));
			if (progress < 1) scoreFrame = requestAnimationFrame(animate);
			else scoreFrame = undefined;
		};
		scoreFrame = requestAnimationFrame(animate);
	},
);

async function submitGuess(): Promise<void> {
	if (!selectedGuess.value) return;
	freshReveal.value = true;
	await confirmGuess(selectedGuess.value);
	if (session.value?.state !== "revealing") freshReveal.value = false;
}

function updateSelectedGuess(coordinates: Coordinates | null): void {
	selectGuess(coordinates);
}

async function advance(): Promise<void> {
	await continueGame();
	if (session.value?.state !== "revealing") freshReveal.value = false;
	if (session.value?.state === "completed") {
		void navigateTo("/resultaat");
	} else if (session.value?.state === "guessing") {
		selectedGuess.value = null;
	}
}

function handleEnter(event: KeyboardEvent): void {
	if (event.key !== "Enter" || event.repeat || event.defaultPrevented ||
		event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
		document.querySelector("dialog[open]") ||
		(event.target !== document.body && event.target !== document.documentElement && event.target !== document.querySelector("main"))) return;
	if (!initialized.value || submitting.value || recoveryRequired.value) return;
	if (session.value?.state === "guessing" && selectedGuess.value) {
		event.preventDefault();
		void submitGuess();
	} else if (session.value?.state === "revealing" && revealResult.value) {
		event.preventDefault();
		void advance();
	}
}

onMounted(async () => {
	window.addEventListener("keydown", handleEnter);
	await startGame();
	if (session.value?.state === "completed") void navigateTo("/resultaat");
});
watch([() => session.value?.state, initialized], ([state, ready]) => {
	if (state === "completed" && ready) void navigateTo("/resultaat");
});
onUnmounted(() => {
	window.removeEventListener("keydown", handleEnter);
	if (scoreFrame !== undefined) cancelAnimationFrame(scoreFrame);
});
</script>