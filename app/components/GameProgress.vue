<template>
	<section class="game-progress" aria-label="Voortgang van de uitdaging">
		<div class="game-progress__summary">
			<div>
				<p class="eyebrow">{{ label }}</p>
				<strong class="game-progress__score">{{ score.toLocaleString("nl-NL") }}</strong>
				<span class="game-progress__maximum"> / 5.000 punten</span>
			</div>
			<div class="game-progress__towers" aria-hidden="true">
				<svg
					v-for="round in rounds"
					:key="round"
					:class="towerClass(round - 1)"
					viewBox="0 0 30 42"
					focusable="false"
				>
					<path
						d="M15 2 11 8v5H7v6H5v20h20V19h-2v-6h-4V8l-4-6Zm-4 16h8v4h-8v-4Zm-1 8h3v3h-3v-3Zm7 0h3v3h-3v-3Z"
						fill="currentColor"
					/>
				</svg>
			</div>
		</div>
		<div class="game-progress__bar" aria-hidden="true">
			<span :style="{ width: `${(completedCount / rounds) * 100}%` }" />
		</div>
	</section>
</template>

<script setup lang="ts">
const props = defineProps<{
	current: number;
	score: number;
	state: "guessing" | "revealing" | "completed";
}>();

const rounds = 5;
const completedCount = computed(() =>
	props.state === "completed" ? rounds : props.current - (props.state === "revealing" ? 0 : 1),
);
const label = computed(
	() =>
		`Kerk ${Math.min(props.current, rounds)} van ${rounds}`,
);

function towerClass(index: number): string {
	if (index < completedCount.value) return "game-progress__tower is-complete";
	if (index === props.current - 1 && props.state !== "completed") {
		return "game-progress__tower is-current";
	}
	return "game-progress__tower";
}
</script>
