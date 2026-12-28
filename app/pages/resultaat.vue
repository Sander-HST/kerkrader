<template>
	<div class="site-shell results-page">
		<header class="site-header">
			<NuxtLink class="brand" to="/" aria-label="Kerkrader.nl, startpagina">
				<span class="brand__mark" aria-hidden="true">K</span>
				<span>Kerkrader<span class="brand__dot">.</span>nl</span>
			</NuxtLink>
			<span class="today-label">Dagelijkse uitdaging</span>
		</header>

		<main v-if="gameResult && rounds.length === 5" class="results-main">
			<section class="results-hero">
				<div class="results-hero__medal" aria-hidden="true">✦</div>
				<p class="eyebrow">Uitdaging afgerond · {{ formattedDate }}</p>
				<h1>{{ performanceTitle }}</h1>
				<p class="results-hero__score">
					<strong>{{ gameResult.totalScore.toLocaleString("nl-NL") }}</strong>
					<span> / {{ gameResult.maxScore.toLocaleString("nl-NL") }} punten</span>
				</p>
				<div class="results-towers" aria-label="Alle vijf kerken gespeeld">
					<svg v-for="round in 5" :key="round" viewBox="0 0 30 42" aria-hidden="true">
						<path
							d="M15 2 11 8v5H7v6H5v20h20V19h-2v-6h-4V8l-4-6Zm-4 16h8v4h-8v-4Zm-1 8h3v3h-3v-3Zm7 0h3v3h-3v-3Z"
							fill="currentColor"
						/>
					</svg>
				</div>
				<p class="countdown">
					<span class="countdown__label">Nieuwe speeldag</span>
					<strong>{{ countdown }}</strong>
				</p>
				<p>De beschikbaarheid van de volgende uitdaging wordt op de nieuwe speeldag gecontroleerd.</p>
				<p v-if="statistics">
					Gemiddelde afstand: <strong>{{ formatDistance(statistics.meanDistance) }}</strong> ·
					Beste ronde: <strong>kerk {{ statistics.bestIndex + 1 }}</strong>
				</p>
			</section>

			<section class="results-list" aria-labelledby="results-list-title">
				<div class="results-list__heading">
					<div>
						<p class="eyebrow">Jouw route</p>
						<h2 id="results-list-title">Vijf kerken later</h2>
					</div>
					<span>{{ gameResult.rounds.length }} / 5</span>
				</div>
				<p>Genummerde cirkels zijn jouw gokken; vierkanten zijn de juiste locaties. Kies een ronde om deze op de kaart te bekijken.</p>
				<button class="button button--secondary" type="button" :aria-pressed="selectedRound === null" @click="selectedRound = null">
					Toon alle rondes
				</button>
				<ClientOnly>
					<ResultsMap :rounds="rounds" :selected="selectedRound" />
					<template #fallback><p>Historische kaart laden…</p></template>
				</ClientOnly>
				<article
					v-for="(round, index) in gameResult.rounds"
					:key="index"
					class="result-row panel"
				>
					<ChurchPhoto />
					<div class="result-row__main">
						<p class="eyebrow">Kerk {{ index + 1 }}</p>
						<h3>{{ round.churchName }}</h3>
						<p>{{ round.location }}</p>
					</div>
					<div class="result-row__distance">
						<span>Afstand</span>
						<strong>{{ formatDistance(round.distanceKm) }}</strong>
					</div>
					<div class="result-row__score">
						<span>Punten</span>
						<strong>+{{ round.score.toLocaleString("nl-NL") }}</strong>
					</div>
					<button class="button button--secondary" type="button" :aria-pressed="selectedRound === index" @click="selectedRound = index">
						Bekijk ronde {{ index + 1 }}
					</button>
				</article>
				<section v-if="selectedRound !== null && gameResult.rounds[selectedRound]" class="panel result-detail" aria-labelledby="result-detail-title">
					<h3 id="result-detail-title">Ronde {{ selectedRound + 1 }}: {{ gameResult.rounds[selectedRound]!.churchName }}</h3>
					<p>{{ gameResult.rounds[selectedRound]!.location }} · {{ formatDistance(gameResult.rounds[selectedRound]!.distanceKm) }} · {{ gameResult.rounds[selectedRound]!.score.toLocaleString("nl-NL") }} punten</p>
					<p>{{ gameResult.rounds[selectedRound]!.historicalDescription }}</p>
				</section>
			</section>

			<div class="results-actions">
				<button class="button button--primary" type="button" @click="shareResults">
					{{ shareLabel }} <span aria-hidden="true">↗</span>
				</button>
				<NuxtLink class="button button--secondary" to="/">Terug naar Kerkrader.nl</NuxtLink>
				<DevResetGame />
			</div>
			<p v-if="shareMessage" class="share-message" role="status">{{ shareMessage }}</p>
			<label v-if="showManualShare" class="share-manual">
				Kopieer deze tekst zelf:
				<textarea readonly :value="createShareText(gameResult)" rows="9" @focus="($event.target as HTMLTextAreaElement).select()" />
			</label>
		</main>
		<div v-else class="loading-panel panel" role="status">
			<p>{{ notice || (gameResult ? "Je volledige resultaat kon niet worden geladen." : "Je resultaat wordt geladen…") }}</p>
			<button v-if="notice" class="button button--primary" type="button" @click="retry">Probeer opnieuw</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import { getAmsterdamDate, millisecondsUntilNextAmsterdamDay } from "../game/dailyDate";
import { completedRounds, createShareText, resultStatistics } from "../game/resultPresentation";

const { gameResult, session, initialized, notice, retry } = useDailyGame();
const millisecondsLeft = ref(millisecondsUntilNextAmsterdamDay());
const today = ref(getAmsterdamDate());
const shareMessage = ref("");
const showManualShare = ref(false);
const selectedRound = ref<number | null>(null);
const rounds = computed(() => completedRounds(gameResult.value, session.value));
const statistics = computed(() => gameResult.value ? resultStatistics(gameResult.value.rounds) : null);
let countdownTimer: number | undefined;

const formattedDate = computed(() => {
	if (!gameResult.value) return "";
	return new Intl.DateTimeFormat("nl-NL", {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "Europe/Amsterdam",
	}).format(new Date(`${gameResult.value.challengeDate}T12:00:00+01:00`));
});

const performanceTitle = computed(() => {
	const score = gameResult.value?.totalScore ?? 0;
	if (score >= 4500) return "Kerkelijk geniaal";
	if (score >= 3500) return "Vaste prik";
	if (score >= 2000) return "Goed op weg";
	return "De volgende staat vast dichterbij";
});

const countdown = computed(() => {
	if (gameResult.value && today.value !== gameResult.value.challengeDate) return "De nieuwe speeldag is begonnen";
	const seconds = Math.max(0, Math.floor(millisecondsLeft.value / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const remainingSeconds = seconds % 60;
	return `over ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
});
const shareLabel = computed(() =>
	typeof navigator !== "undefined" && typeof navigator.share === "function"
		? "Deel je score"
		: "Kopieer je score",
);

function formatDistance(distanceKm: number): string {
	if (distanceKm < 1) return `${Math.round(distanceKm * 1000).toLocaleString("nl-NL")} m`;
	return `${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(distanceKm)} km`;
}

async function shareResults(): Promise<void> {
	if (!gameResult.value) return;
	const text = createShareText(gameResult.value);
	shareMessage.value = "";
	showManualShare.value = false;
	try {
		if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
			await navigator.share({ title: "Mijn Kerkrader-score", text });
			shareMessage.value = "Je score is gedeeld.";
			return;
		}
		if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
			throw new Error("Kopiëren wordt niet ondersteund in deze browser.");
		}
		await navigator.clipboard.writeText(text);
		shareMessage.value = "Je spoiler-vrije score staat op je klembord.";
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") {
			shareMessage.value = "Delen geannuleerd.";
			return;
		}
		try {
			if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text);
				shareMessage.value = "Je spoiler-vrije score staat op je klembord.";
				return;
			}
		} catch { /* Offer the same safe text for manual copying. */ }
		showManualShare.value = true;
		shareMessage.value = "Delen of kopiëren lukte niet. Kopieer de tekst hieronder zelf.";
	}
}

onMounted(() => {
	if (!gameResult.value && initialized.value) {
		void navigateTo("/");
		return;
	}
	countdownTimer = window.setInterval(() => {
		millisecondsLeft.value = millisecondsUntilNextAmsterdamDay();
		today.value = getAmsterdamDate();
	}, 1000);
});
onUnmounted(() => {
	if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
});

watch([initialized, gameResult], () => {
	if (initialized.value && !gameResult.value) void navigateTo("/");
});
</script>