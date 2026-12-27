<template>
	<div class="game-map" :class="{ 'game-map--locked': !allowGuess || reveal }">
		<div ref="mapCanvas" class="game-map__canvas">
			<ClientOnly>
				<LMap
					:center="mapCenter"
					:zoom="mapZoom"
					:min-zoom="3"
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
					@dblclick="handleMapDoubleClick"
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
						:lat-lng="[guess.lat, guess.lng]"
						:z-index-offset="1000"
					>
						<LIcon
							:icon-url="guessPinUrl"
							:icon-size="[38, 50]"
							:icon-anchor="[19, 48]"
							class-name="game-map__guess-pin"
						/>
					</LMarker>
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
			<summary>Alternatief: coördinaten invoeren</summary>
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

interface MapInstance {
	invalidateSize(options?: { pan?: boolean; debounceMoveend?: boolean }): MapInstance;
}

const props = defineProps<{
	guess: Coordinates | null;
	result: RoundResult | null;
	reveal: boolean;
	allowGuess: boolean;
}>();

const emit = defineEmits<{
	guess: [coordinates: Coordinates | null];
	pending: [value: boolean];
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

watch(
	() => [props.reveal, props.result, props.guess] as const,
	([reveal, result, guess]) => {
		if (!reveal || !result || !guess) return;
		mapCenter.value = [
			(guess.lat + result.correctCoordinates.lat) / 2,
			(guess.lng + result.correctCoordinates.lng) / 2,
		];
		mapZoom.value = Math.max(
			4,
			Math.min(14, Math.floor(12 - Math.log2(Math.max(result.distanceKm, 1) / 5))),
		);
	},
	{ immediate: true },
);

let mapInstance: MapInstance | null = null;
let resizeObserver: ResizeObserver | null = null;
let pendingClick: ReturnType<typeof setTimeout> | undefined;
const activePointers = new Map<number, { x: number; y: number }>();
let pointerMoved = false;
let ignoreNextClick = false;

function handleMapReady(map: MapInstance): void {
	mapInstance = map;
	map.invalidateSize({ pan: false });
}

function cancelPendingClick(): void {
	if (pendingClick === undefined) return;
	clearTimeout(pendingClick);
	pendingClick = undefined;
	emit("pending", false);
}

watch(() => [props.allowGuess, props.reveal] as const, ([allowGuess, reveal]) => {
	if (!allowGuess || reveal) cancelPendingClick();
});

onMounted(() => {
	if (!mapCanvas.value) return;
	mapCanvas.value.addEventListener("mousedown", handleMouseDown, true);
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
	mapCanvas.value?.removeEventListener("mousedown", handleMouseDown, true);
	mapCanvas.value?.removeEventListener("pointerdown", handlePointerDown, true);
	mapCanvas.value?.removeEventListener("pointermove", handlePointerMove, true);
	mapCanvas.value?.removeEventListener("pointerup", handlePointerEnd, true);
	mapCanvas.value?.removeEventListener("pointercancel", handlePointerEnd, true);
	cancelPendingClick();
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
	originalEvent?: { detail?: number };
}): void {
	if (!props.allowGuess || props.reveal || !event.latlng) return;
	if (ignoreNextClick) {
		ignoreNextClick = false;
		return;
	}
	cancelPendingClick();
	if ((event.originalEvent?.detail ?? 0) > 1) return;
	const coordinates = { lat: event.latlng.lat, lng: event.latlng.lng };
	pendingClick = setTimeout(() => {
		pendingClick = undefined;
		if (props.allowGuess && !props.reveal) emit("guess", coordinates);
		emit("pending", false);
	}, 500);
	emit("pending", true);
}

function handleMapDoubleClick(): void {
	cancelPendingClick();
}

function handleMouseDown(event: MouseEvent): void {
	if (event.detail > 1) cancelPendingClick();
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
	cancelPendingClick();
	emit("guess", {
		lat: Number(latitudeInput.value),
		lng: Number(longitudeInput.value),
	});
}
</script>
