<template>
	<div class="site-shell results-page">
		<header class="site-header">
			<NuxtLink class="brand" to="/" aria-label="Kerkrader.nl, startpagina">
				<span class="brand__mark" aria-hidden="true">K</span>
				<span>Kerkrader<span class="brand__dot">.</span>nl</span>
			</NuxtLink>
			<span class="today-label">Dagelijkse uitdaging</span>
		</header>

		<main v-if="gameResult" class="results-main">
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
					<span class="countdown__label">De volgende uitdaging over</span>
					<strong>{{ countdown }}</strong>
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
				<article
					v-for="(round, index) in gameResult.rounds"
					:key="round.churchId"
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
				</article>
			</section>

			<div class="results-actions">
				<button class="button button--primary" type="button" @click="shareResults">
					{{ shareLabel }} <span aria-hidden="true">↗</span>
				</button>
				<NuxtLink class="button button--secondary" to="/">Terug naar Kerkrader.nl</NuxtLink>
				<DevResetGame />
			</div>
			<p v-if="shareMessage" class="share-message" role="status">{{ shareMessage }}</p>
		</main>
		<div v-else class="loading-panel panel" role="status">
			<p>{{ notice || "Je resultaat wordt geladen…" }}</p>
			<button v-if="notice" class="button button--primary" type="button" @click="retry">Probeer opnieuw</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import { millisecondsUntilNextAmsterdamDay } from "../game/dailyDate";

const { gameResult, initialized, notice, retry } = useDailyGame();
const millisecondsLeft = ref(millisecondsUntilNextAmsterdamDay());
const shareMessage = ref("");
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
	const seconds = Math.max(0, Math.floor(millisecondsLeft.value / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const remainingSeconds = seconds % 60;
	return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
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

function createShareText(): string {
	const result = gameResult.value;
	if (!result) return "";
	const indicators = result.rounds
		.map((round, index) => {
			const mark = round.score >= 800 ? "🟩" : round.score >= 400 ? "🟨" : "🟧";
			return `Kerk ${index + 1}: ${mark}`;
		})
		.join("\n");
	return `Kerkrader.nl · ${result.challengeDate}\n${result.totalScore.toLocaleString("nl-NL")} / ${result.maxScore.toLocaleString("nl-NL")} punten\n${indicators}\n\nRaad waar de kerk staat: https://kerkrader.nl`;
}

async function shareResults(): Promise<void> {
	const text = createShareText();
	try {
		if (typeof navigator.share === "function") {
			await navigator.share({ title: "Mijn Kerkrader-score", text });
			shareMessage.value = "Je score is gedeeld.";
			return;
		}
		if (!navigator.clipboard?.writeText) {
			throw new Error("Kopiëren wordt niet ondersteund in deze browser.");
		}
		await navigator.clipboard.writeText(text);
		shareMessage.value = "Je spoiler-vrije score staat op je klembord.";
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") return;
		console.error("De score kon niet worden gedeeld of gekopieerd.", error);
		shareMessage.value =
			"De score delen lukte niet. Controleer de deel- of klembordtoestemming van je browser.";
	}
}

onMounted(() => {
	if (!gameResult.value && initialized.value) {
		void navigateTo("/");
		return;
	}
	countdownTimer = window.setInterval(() => {
		millisecondsLeft.value = millisecondsUntilNextAmsterdamDay();
	}, 1000);
});
onUnmounted(() => {
	if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
});

watch([initialized, gameResult], () => {
	if (initialized.value && !gameResult.value) void navigateTo("/");
});
</script>