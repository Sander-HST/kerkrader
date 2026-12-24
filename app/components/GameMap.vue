<template>
	<div class="game-map" :class="{ 'game-map--locked': !allowGuess || reveal }">
		<div class="game-map__canvas">
			<ClientOnly>
				<LMap
					:key="`${reveal}-${current}`"
					:center="mapCenter"
					:zoom="mapZoom"
					:min-zoom="3"
					:max-zoom="19"
					:options="{ scrollWheelZoom: true, zoomControl: true, zoomAnimation: false }"
					@click="handleMapClick"
				>
					<LTileLayer
						:url="tileUrl"
						:attribution="attribution"
						layer-type="base"
						name="Esri World Imagery"
					/>
					<LMarker
						v-if="guess"
						:lat-lng="[guess.lat, guess.lng]"
					/>
					<template v-if="reveal && result">
						<LMarker
							:lat-lng="[result.correctCoordinates.lat, result.correctCoordinates.lng]"
						/>
						<LPolyline
							v-if="guess"
							:lat-lngs="[
								[guess.lat, guess.lng],
								[result.correctCoordinates.lat, result.correctCoordinates.lng],
							]"
							:color="'#a35d43'"
							:weight="3"
							:dash-array="'7 8'"
						/>
					</template>
				</LMap>
				<template #fallback>
					<div class="game-map__fallback" role="status">Satellietkaart laden…</div>
				</template>
			</ClientOnly>
		</div>
		<p class="game-map__help" aria-live="polite">
			<template v-if="reveal">Jouw gok en de juiste plek staan op de kaart.</template>
			<template v-else-if="guess">Tik op de kaart om je marker te verplaatsen.</template>
			<template v-else>Klik of tik op de kaart om je gok te plaatsen.</template>
		</p>
		<details v-if="allowGuess && !reveal" class="coordinate-entry">
			<summary>Marker plaatsen met coördinaten</summary>
			<form class="coordinate-entry__form" @submit.prevent="submitCoordinates">
				<label>
					Breedtegraad
					<input v-model="latitudeInput" inputmode="decimal" type="number" step="any" min="-90" max="90">
				</label>
				<label>
					Lengtegraad
					<input v-model="longitudeInput" inputmode="decimal" type="number" step="any" min="-180" max="180">
				</label>
				<button class="button button--secondary" type="submit" :disabled="!validCoordinates">
					Plaats marker
				</button>
			</form>
		</details>
	</div>
</template>

<script setup lang="ts">
import type { Coordinates, RoundResult } from "../game/models";

const props = defineProps<{
	current: number;
	guess: Coordinates | null;
	result: RoundResult | null;
	reveal: boolean;
	allowGuess: boolean;
}>();

const emit = defineEmits<{
	guess: [coordinates: Coordinates];
}>();
const latitudeInput = ref<string | number>("");
const longitudeInput = ref<string | number>("");

const DEFAULT_TILE_URL =
	"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const tileUrl = import.meta.env.VITE_MAP_TILE_URL || DEFAULT_TILE_URL;
const attribution =
	import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
	"Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community";

const mapCenter = computed(() => {
	if (props.reveal && props.guess && props.result) {
		return [
			(props.guess.lat + props.result.correctCoordinates.lat) / 2,
			(props.guess.lng + props.result.correctCoordinates.lng) / 2,
		] as [number, number];
	}
	return props.guess
		? [props.guess.lat, props.guess.lng] as [number, number]
		: [52.1326, 5.2913] as [number, number];
});

const mapZoom = computed(() => {
	if (!props.reveal || !props.guess || !props.result) return props.guess ? 10 : 7;
	return Math.max(
		4,
		Math.min(14, Math.floor(12 - Math.log2(Math.max(props.result.distanceKm, 1) / 5))),
	);
});
const validCoordinates = computed(() => {
	if (!String(latitudeInput.value).trim() || !String(longitudeInput.value).trim()) return false;
	const lat = Number(latitudeInput.value);
	const lng = Number(longitudeInput.value);
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lng) &&
		lat >= -90 &&
		lat <= 90 &&
		lng >= -180 &&
		lng <= 180
	);
});

function handleMapClick(event: { latlng?: { lat: number; lng: number } }): void {
	if (!props.allowGuess || props.reveal || !event.latlng) return;
	emit("guess", { lat: event.latlng.lat, lng: event.latlng.lng });
}

function submitCoordinates(): void {
	if (!validCoordinates.value) return;
	emit("guess", {
		lat: Number(latitudeInput.value),
		lng: Number(longitudeInput.value),
	});
}
</script>
