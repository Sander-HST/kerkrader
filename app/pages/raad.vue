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

				<div class="game-layout">
					<section class="game-clue panel">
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
						<GameMap
							:guess="selectedGuess"
							:result="revealResult"
							:reveal="session.state === 'revealing'"
							:allow-guess="session.state === 'guessing' && !submitting"
							@guess="updateSelectedGuess"
							@pending="pendingGuess = $event"
						/>

						<div v-if="revealResult" class="reveal-card" aria-live="polite">
							<div class="reveal-card__heading">
								<div>
									<p class="eyebrow">Je zocht naar</p>
									<h2>{{ revealResult.churchName }}</h2>
									<p>{{ revealResult.location }}</p>
								</div>
								<div class="round-points">
									<strong>+{{ revealResult.score.toLocaleString("nl-NL") }}</strong>
									<span>punten</span>
								</div>
							</div>
							<p class="reveal-card__distance">
								<span aria-hidden="true">↗</span>
								{{ distanceLabel }} tussen jouw gok en de kerk
							</p>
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
								:disabled="!selectedGuess || submitting || pendingGuess"
								@click="submitGuess"
							>
								{{ submitting ? "Je gok wordt vastgelegd…" : "Bevestig je gok" }}
							</button>
							<button
								v-else
								class="button button--primary"
								type="button"
								:disabled="submitting"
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
				<button v-if="notice || (initialized && !session)" class="button button--primary" type="button" :disabled="submitting" @click="startGame">Start de uitdaging</button>
			</div>
		</main>
	</div>
</template>

<script setup lang="ts">
import type { Coordinates } from "../game/models";

const {
	challenge,
	initialized,
	session,
	notice,
	submitting,
	currentPrompt,
	revealResult,
	startGame,
	selectGuess,
	confirmGuess,
	continueGame,
} = useDailyGame();
const selectedGuess = ref<Coordinates | null>(null);
const pendingGuess = ref(false);

watch(
	() => [session.value?.roundIndex, session.value?.rounds[session.value.roundIndex]?.guess],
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
const distanceLabel = computed(() => {
	if (!revealResult.value) return "";
	if (revealResult.value.distanceKm < 1) {
		return `${Math.round(revealResult.value.distanceKm * 1000).toLocaleString("nl-NL")} meter`;
	}
	return `${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(revealResult.value.distanceKm)} km`;
});

function submitGuess(): void {
	if (!selectedGuess.value) return;
	void confirmGuess(selectedGuess.value);
}

function updateSelectedGuess(coordinates: Coordinates | null): void {
	selectedGuess.value = coordinates;
	selectGuess(coordinates);
}

async function advance(): Promise<void> {
	await continueGame();
	if (session.value?.state === "completed") {
		void navigateTo("/resultaat");
	} else if (session.value?.state === "guessing") {
		selectedGuess.value = null;
	}
}

onMounted(async () => {
	await startGame();
	if (session.value?.state === "completed") void navigateTo("/resultaat");
});
</script>