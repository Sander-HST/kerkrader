<template>
	<div class="game-map" :class="{ 'game-map--locked': !allowGuess || reveal }">
		<div ref="mapCanvas" class="game-map__canvas">
			<ClientOnly>
				<LMap
					:center="mapCenter"
					:zoom="mapZoom"
					:min-zoom="0"
					:max-zoom="19"
					:options="{
						scrollWheelZoom: true,
						doubleClickZoom: true,
						touchZoom: true,
						zoomControl: true,
						keyboard: true,
						zoomAnimation: true,
						fadeAnimation: true,
						markerZoomAnimation: true,
					}"
					@click="handleMapClick"
					@ready="handleMapReady"
				>
					<LTileLayer
						:url="tileUrl"
						:attribution="attribution"
						layer-type="base"
						name="Esri World Imagery"
						:options="{
							updateWhenZooming: false,
							updateWhenIdle: true,
							keepBuffer: 2,
							errorTileUrl,
						}"
					/>
					<LMarker
						v-if="guess"
						:lat-lng="guessPosition"
						:z-index-offset="1000"
					>
						<LIcon
							:icon-url="guessPinUrl"
							:icon-size="[38, 50]"
							:icon-anchor="[19, 48]"
							:class-name="coincident ? 'game-map__guess-pin game-map__guess-pin--coincident' : 'game-map__guess-pin'"
						/>
					</LMarker>
					<template v-if="reveal && result">
						<LMarker
							:lat-lng="[result.correctCoordinates.lat, result.correctCoordinates.lng]"
							:z-index-offset="900"
						>
							<LIcon
								:icon-url="answerPinUrl"
								:icon-size="[38, 50]"
								:icon-anchor="[19, 48]"
								class-name="game-map__answer-pin"
							/>
						</LMarker>
						<LPolyline
							v-if="guess"
							:lat-lngs="revealLine"
							color="#fff9eb"
							:weight="5"
							dash-array="7 8"
							:class-name="animateReveal ? 'game-map__reveal-line game-map__reveal-line--animated' : 'game-map__reveal-line'"
						>
							<LTooltip :options="{ permanent: true, direction: 'top', offset: [0, result.distanceKm < 1 ? -56 : -12], className: 'game-map__distance' }">
								{{ formatRevealDistance(result.distanceKm) }}
							</LTooltip>
						</LPolyline>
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
import { formatRevealDistance, revealPoints } from "../game/revealPresentation";

interface MapInstance {
	invalidateSize(options?: { pan?: boolean; debounceMoveend?: boolean }): MapInstance;
	fitBounds(bounds: [[number, number], [number, number]], options: {
		padding: [number, number];
		maxZoom: number;
		animate: boolean;
		duration: number;
	}): MapInstance;
}

const props = defineProps<{
	guess: Coordinates | null;
	result: RoundResult | null;
	reveal: boolean;
	allowGuess: boolean;
	animateReveal: boolean;
}>();

const emit = defineEmits<{
	guess: [coordinates: Coordinates | null];
}>();
const latitudeInput = ref<string | number>("");
const longitudeInput = ref<string | number>("");
const mapCanvas = ref<HTMLElement | null>(null);
const mapCenter = ref<[number, number]>([52.1326, 5.2913]);
const mapZoom = ref(7);

const DEFAULT_TILE_URL =
	"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const tileUrl = import.meta.env.VITE_MAP_TILE_URL || DEFAULT_TILE_URL;
const attribution =
	import.meta.env.VITE_MAP_TILE_ATTRIBUTION ||
	"Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community";
const errorTileUrl = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#d9d8cf"/></svg>',
)}`;
const guessPinUrl = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="38" height="50" viewBox="0 0 38 50"><path d="M19 2C9.6 2 2 9.6 2 19c0 12.3 17 29 17 29s17-16.7 17-29C36 9.6 28.4 2 19 2Z" fill="#a35d43" stroke="#f5f2e9" stroke-width="3"/><circle cx="19" cy="18" r="7" fill="#f5f2e9"/><circle cx="19" cy="18" r="3" fill="#344d40"/></svg>',
)}`;
const answerPinUrl = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="38" height="50" viewBox="0 0 38 50"><path d="M19 2C9.6 2 2 9.6 2 19c0 12.3 17 29 17 29s17-16.7 17-29C36 9.6 28.4 2 19 2Z" fill="#344d40" stroke="#fff9eb" stroke-width="3"/><path d="M19 10v17M14 15h10" stroke="#fff9eb" stroke-width="3" stroke-linecap="round"/></svg>',
)}`;
const revealLine = computed<[[number, number], [number, number]]>(() =>
	props.guess && props.result ? revealPoints(props.guess, props.result.correctCoordinates) : [[0, 0], [0, 0]],
);
const guessPosition = computed<[number, number]>(() =>
	props.reveal && props.result && props.guess ? revealLine.value[0] : [props.guess?.lat ?? 0, props.guess?.lng ?? 0],
);
const coincident = computed(() => Boolean(props.reveal && props.guess && props.result &&
	props.guess.lat === props.result.correctCoordinates.lat &&
	props.guess.lng === props.result.correctCoordinates.lng));

watch(
	() => [props.reveal, props.result, props.guess] as const,
	([reveal]) => {
		if (!reveal) framedReveal = false;
		else frameReveal();
	},
	{ flush: "post" },
);

let mapInstance: MapInstance | null = null;
let framedReveal = false;
let resizeObserver: ResizeObserver | null = null;
const activePointers = new Map<number, { x: number; y: number }>();
let pointerMoved = false;
let ignoreNextClick = false;

function handleMapReady(map: MapInstance): void {
	mapInstance = map;
	map.invalidateSize({ pan: false });
	frameReveal();
}

function frameReveal(): void {
	if (framedReveal || !mapInstance || !props.reveal || !props.result || !props.guess) return;
	framedReveal = true;
	const padding = Math.min(60, Math.max(30, (mapCanvas.value?.clientWidth ?? 400) * 0.1));
	mapInstance.fitBounds(revealLine.value, {
		padding: [padding, padding],
		maxZoom: 14,
		animate: props.animateReveal && !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
		duration: 0.8,
	});
}

onMounted(() => {
	if (!mapCanvas.value) return;
	mapCanvas.value.addEventListener("pointerdown", handlePointerDown, true);
	mapCanvas.value.addEventListener("pointermove", handlePointerMove, true);
	mapCanvas.value.addEventListener("pointerup", handlePointerEnd, true);
	mapCanvas.value.addEventListener("pointercancel", handlePointerEnd, true);
	if (typeof ResizeObserver !== "undefined") {
		resizeObserver = new ResizeObserver(() => {
			mapInstance?.invalidateSize({ pan: false, debounceMoveend: true });
		});
		resizeObserver.observe(mapCanvas.value);
	}
});

onUnmounted(() => {
	resizeObserver?.disconnect();
	mapCanvas.value?.removeEventListener("pointerdown", handlePointerDown, true);
	mapCanvas.value?.removeEventListener("pointermove", handlePointerMove, true);
	mapCanvas.value?.removeEventListener("pointerup", handlePointerEnd, true);
	mapCanvas.value?.removeEventListener("pointercancel", handlePointerEnd, true);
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

function handleMapClick(event: {
	latlng?: { lat: number; lng: number };
}): void {
	if (!props.allowGuess || props.reveal || !event.latlng) return;
	if (ignoreNextClick) {
		ignoreNextClick = false;
		return;
	}
	emit("guess", { lat: event.latlng.lat, lng: event.latlng.lng });
}

function handlePointerDown(event: PointerEvent): void {
	if (activePointers.size === 0) {
		pointerMoved = false;
		ignoreNextClick = false;
	}
	activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
}

function handlePointerMove(event: PointerEvent): void {
	const origin = activePointers.get(event.pointerId);
	if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 6) {
		pointerMoved = true;
	}
}

function handlePointerEnd(event: PointerEvent): void {
	if (pointerMoved) ignoreNextClick = true;
	activePointers.delete(event.pointerId);
}

function submitCoordinates(): void {
	if (!validCoordinates.value) return;
	emit("guess", {
		lat: Number(latitudeInput.value),
		lng: Number(longitudeInput.value),
	});
}
</script>
