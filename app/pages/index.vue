<template>
	<div class="flex flex-col justify-between min-h-screen bg-paper text-ink">
		<header class="flex flex-col text-center p-4">
			{{ currentDate }}
		</header>
		<main class="flex flex-col items-center justify-center p-4 text-center">
			<h1 class="text-3xl font-bold">Kerkrader.nl</h1>
			<h2 class="text-xl font-semibold">Raad waar de kerk staat.</h2>
			<p class="max-w-md">
				Ontdek iedere dag vijf Nederlandse kerken. Bekijk de foto, lees
				de aanwijzingen en ontdek hoe goed jij Nederland kent.
			</p>
			<router-link
				to="/raad"
				class="button m-2 bg-primary text-paper hover:bg-accent p-4 rounded-lg"
				>Speel de dagelijkse uitdaging.</router-link
			>
			<DevResetGame />
		</main>
		<footer class="flex flex-col text-center text-xs p-4">
			<a href="https://kerkrade.nl" class="hover:underline"
				>Toch op zoek naar een gemeente in Zuid-Limburg?</a
			>
		</footer>
	</div>
</template>

<script lang="ts" setup>
const currentDate = new Date().toLocaleDateString("nl-NL", {
	weekday: "long",
	year: "numeric",
	month: "long",
	day: "numeric",
});
</script>
