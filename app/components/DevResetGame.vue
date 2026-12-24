<template>
	<div v-if="isDevelopment">
		<button class="button button--secondary" type="button" :disabled="resetting" @click="resetGame">
			{{ resetting ? "Spel wordt gewist…" : "Opnieuw beginnen (ontwikkeling)" }}
		</button>
		<p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
	</div>
</template>

<script setup lang="ts">
import { clearLocalGameDraft } from "../composables/useDailyGame";

const config = useRuntimeConfig();
const isDevelopment = import.meta.dev && String(config.public.devGameResetEnabled).toLowerCase() === "true";
const resetting = ref(false);
const errorMessage = ref("");

async function resetGame(): Promise<void> {
	if (resetting.value) return;
	resetting.value = true;
	errorMessage.value = "";
	try {
		clearLocalGameDraft();
		await $fetch("/api/game/reset", { method: "POST" });
		window.location.assign("/raad");
	} catch (error) {
		console.error("Het spel kon niet opnieuw worden gestart.", error);
		errorMessage.value = "Opnieuw beginnen is niet gelukt. Probeer het opnieuw.";
		resetting.value = false;
	}
}
</script>
