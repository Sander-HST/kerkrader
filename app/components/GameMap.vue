<template>
	<div class="game-map" :class="{ 'game-map--locked': !allowGuess || reveal }">
		<div ref="mapCanvas" class="game-map__canvas">
			<div v-if="renderer === 'custom'" ref="customCanvas" class="game-map__custom" />
			<ClientOnly v-else>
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
			<p v-if="mapNotice" class="game-map__notice" role="status">{{ mapNotice }}</p>
		</div>
		<fieldset v-if="renderer === 'custom'" class="game-map__hints">
			<legend>Kaartaanwijzingen</legend>
			<label v-for="group in hintOptions" :key="group.id">
				<input
					type="checkbox"
					:checked="hintVisibility[group.id]"
					:disabled="group.requiresGlyphs && !glyphsAvailable"
					@change="toggleHint(group.id, $event)"
				>
				{{ group.label }}
			</label>
			<p v-if="!glyphsAvailable" class="game-map__glyph-note">
				Kaartnamen zijn uitgeschakeld; stel een eigen Noto Serif-glyphserver in om namen te tonen.
			</p>
		</fieldset>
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
import { createAtlasStyle, disableLabelLayers, hintGroups, isGlyphLoadError, type HintGroup } from "../cartography/style";
import { resolveArchiveUrl } from "../cartography/archive";

interface MapInstance {
	invalidateSize(options?: { pan?: boolean; debounceMoveend?: boolean }): MapInstance;
	fitBounds(bounds: [[number, number], [number, number]], options: {
		padding: [number, number];
		maxZoom: number;
		animate: boolean;
		duration: number;
	}): MapInstance;
}

type CustomMap = import("maplibre-gl").Map;
type CustomMarker = import("maplibre-gl").Marker;
type HintState = Record<HintGroup, boolean>;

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
const customCanvas = ref<HTMLElement | null>(null);
const mapCenter = ref<[number, number]>([52.1326, 5.2913]);
const mapZoom = ref(7);
const config = useRuntimeConfig();
const configuredArchiveUrl = config.public.cartographyArchiveUrl;
const manifestUrl = config.public.cartographyManifestUrl;
const glyphsUrl = config.public.cartographyGlyphsUrl;
const customRequested = config.public.gameMapMode === "custom";
const archiveUrl = ref(configuredArchiveUrl);
const renderer = ref<"custom" | "satellite">(
	customRequested && (configuredArchiveUrl || manifestUrl) ? "custom" : "satellite",
);
const mapNotice = ref(
	customRequested && !configuredArchiveUrl && !manifestUrl
		? "De historische kaart is niet ingesteld; de satellietkaart wordt getoond."
		: "",
);
const glyphsAvailable = ref(Boolean(glyphsUrl));
const hintVisibility = reactive<HintState>({
	places: false, boundaries: false, streets: false, churches: false, churchNames: false,
});
const hintOptions: { id: HintGroup; label: string; requiresGlyphs?: boolean }[] = [
	{ id: "places", label: "Plaatsnamen", requiresGlyphs: true },
	{ id: "boundaries", label: "Gemeentegrenzen" },
	{ id: "streets", label: "Straatnamen", requiresGlyphs: true },
	{ id: "churches", label: "Kerken benadrukken" },
	{ id: "churchNames", label: "Kerknamen", requiresGlyphs: true },
];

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
		else {
			frameReveal();
			frameCustomReveal();
		}
		syncCustomOverlays();
	},
	{ flush: "post" },
);

let mapInstance: MapInstance | null = null;
let customMap: CustomMap | null = null;
let customMaplibre: typeof import("maplibre-gl") | null = null;
let customProtocol: (() => void) | null = null;
let guessMarker: CustomMarker | null = null;
let answerMarker: CustomMarker | null = null;
let distanceMarker: CustomMarker | null = null;
let framedReveal = false;
let resizeObserver: ResizeObserver | null = null;
const activePointers = new Map<number, { x: number; y: number }>();
let pointerMoved = false;
let ignoreNextClick = false;
let guessBeforeDoubleClick: Coordinates | null | undefined;

function handleMapReady(map: MapInstance): void {
	mapInstance = map;
	map.invalidateSize({ pan: false });
	frameReveal();
}

function toggleHint(group: HintGroup, event: Event): void {
	hintVisibility[group] = (event.target as HTMLInputElement).checked;
	for (const id of hintGroups[group]) {
		if (customMap?.getLayer(id)) {
			customMap.setLayoutProperty(id, "visibility", hintVisibility[group] ? "visible" : "none");
		}
	}
}

function createCustomMarker(url: string, className: string): HTMLElement {
	const wrapper = document.createElement("div");
	wrapper.className = "game-map__custom-pin";
	const image = document.createElement("img");
	image.className = className;
	image.src = url;
	image.alt = "";
	image.draggable = false;
	wrapper.append(image);
	return wrapper;
}

function syncCustomOverlays(): void {
	if (!customMap || !customMaplibre) return;
	if (props.guess) {
		const position: [number, number] = [props.guess.lng, props.guess.lat];
		if (!guessMarker) {
			guessMarker = new customMaplibre.Marker({
				element: createCustomMarker(guessPinUrl, "game-map__guess-pin"),
				anchor: "bottom",
			}).setLngLat(position).addTo(customMap);
		} else {
			guessMarker.setLngLat(position);
		}
	} else {
		guessMarker?.remove();
		guessMarker = null;
	}
	if (props.reveal && props.result) {
		const position: [number, number] = [
			props.result.correctCoordinates.lng,
			props.result.correctCoordinates.lat,
		];
		if (!answerMarker) {
			answerMarker = new customMaplibre.Marker({
				element: createCustomMarker(answerPinUrl, "game-map__answer-pin"),
				anchor: "bottom",
			}).setLngLat(position).addTo(customMap);
		} else {
			answerMarker.setLngLat(position);
		}
		if (props.guess) {
			const midpoint: [number, number] = [
				(props.guess.lng + position[0]) / 2,
				(props.guess.lat + position[1]) / 2,
			];
			if (!distanceMarker) {
				const label = document.createElement("div");
				label.className = "game-map__custom-distance";
				label.textContent = formatRevealDistance(props.result.distanceKm);
				distanceMarker = new customMaplibre.Marker({ element: label, anchor: "bottom" })
					.setLngLat(midpoint)
					.addTo(customMap);
			} else {
				distanceMarker.setLngLat(midpoint);
			}
			const label = distanceMarker.getElement();
			label.textContent = formatRevealDistance(props.result.distanceKm);
		} else {
			distanceMarker?.remove();
			distanceMarker = null;
		}
	} else {
		answerMarker?.remove();
		answerMarker = null;
		distanceMarker?.remove();
		distanceMarker = null;
	}
	const source = customMap.getSource("game-reveal") as
		| { setData(data: GeoJSON.FeatureCollection<GeoJSON.LineString>): void }
		| undefined;
	const coordinates = props.reveal && props.result && props.guess
		? [[props.guess.lng, props.guess.lat], [props.result.correctCoordinates.lng, props.result.correctCoordinates.lat]]
		: [];
	source?.setData({
		type: "FeatureCollection",
		features: coordinates.length
			? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } }]
			: [],
	});
}

function installCustomRevealLine(): void {
	if (!customMap || customMap.getSource("game-reveal")) return;
	customMap.addSource("game-reveal", {
		type: "geojson",
		data: { type: "FeatureCollection", features: [] },
	});
	customMap.addLayer({
		id: "game-reveal-line",
		type: "line",
		source: "game-reveal",
		paint: { "line-color": "#fff9eb", "line-width": 5, "line-dasharray": [2, 2] },
	});
	syncCustomOverlays();
}

function applyCustomHints(): void {
	if (!customMap?.getStyle()?.layers) return;
	for (const group of Object.keys(hintGroups) as HintGroup[]) {
		for (const id of hintGroups[group]) {
			if (customMap.getLayer(id)) {
				customMap.setLayoutProperty(id, "visibility", hintVisibility[group] ? "visible" : "none");
			}
		}
	}
}

function disableCustomGlyphs(): void {
	if (!customMap) return;
	disableLabelLayers(customMap);
	glyphsAvailable.value = false;
	for (const group of ["places", "streets", "churchNames"] as const) {
		hintVisibility[group] = false;
	}
	mapNotice.value = "Kaartnamen zijn niet beschikbaar; de kaart blijft zonder tekstlabels werken.";
}

function fallbackToSatellite(): void {
	customMap?.remove();
	customMap = null;
	customProtocol?.();
	customProtocol = null;
	customMaplibre = null;
	guessMarker = null;
	answerMarker = null;
	distanceMarker = null;
	renderer.value = "satellite";
	mapNotice.value = "De historische kaart kon niet worden geladen; de satellietkaart wordt getoond. Controleer de kaartverbinding of -configuratie.";
}

function frameCustomReveal(): void {
	if (framedReveal || !customMap || !props.reveal || !props.result || !props.guess) return;
	framedReveal = true;
	const first = revealLine.value[0];
	const second = revealLine.value[1];
	const padding = Math.min(60, Math.max(30, (mapCanvas.value?.clientWidth ?? 400) * 0.1));
	customMap.fitBounds(
		[[Math.min(first[1], second[1]), Math.min(first[0], second[0])],
			[Math.max(first[1], second[1]), Math.max(first[0], second[0])]],
		{
			padding,
			maxZoom: 14,
			duration: props.animateReveal && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 800 : 0,
		},
	);
}

async function initializeCustomMap(): Promise<void> {
	if (!customCanvas.value) return;
	try {
		archiveUrl.value = await resolveArchiveUrl(configuredArchiveUrl, manifestUrl);
		const [maplibre, pmtiles] = await Promise.all([
			import("maplibre-gl"),
			import("pmtiles"),
			import("maplibre-gl/dist/maplibre-gl.css"),
		]);
		if (!customCanvas.value || renderer.value !== "custom") return;
		const protocol = new pmtiles.Protocol();
		maplibre.addProtocol("pmtiles", protocol.tile);
		customProtocol = () => maplibre.removeProtocol("pmtiles");
		customMaplibre = maplibre;
		customMap = new maplibre.Map({
			container: customCanvas.value,
			style: createAtlasStyle(archiveUrl.value, glyphsAvailable.value ? glyphsUrl : ""),
			center: [mapCenter.value[1], mapCenter.value[0]],
			zoom: mapZoom.value,
			minZoom: 4,
			maxZoom: 19,
			attributionControl: { compact: false },
		});
		customMap.addControl(new maplibre.NavigationControl(), "top-right");
		customMap.on("load", () => {
			installCustomRevealLine();
			applyCustomHints();
			customMap?.resize();
			frameCustomReveal();
		});
		customMap.on("style.load", () => {
			installCustomRevealLine();
			applyCustomHints();
		});
		customMap.on("click", (event) => {
			if (!props.allowGuess || props.reveal || event.originalEvent.detail > 1) return;
			guessBeforeDoubleClick = props.guess;
			emit("guess", { lat: event.lngLat.lat, lng: event.lngLat.lng });
		});
		customMap.on("dblclick", () => {
			if (guessBeforeDoubleClick !== undefined) emit("guess", guessBeforeDoubleClick);
		});
		customMap.on("error", (event) => {
			if (isGlyphLoadError(event.error)) disableCustomGlyphs();
			else if (renderer.value === "custom") fallbackToSatellite();
		});
		customMap.on("moveend", () => {
			if (!customMap) return;
			mapZoom.value = customMap.getZoom();
			const center = customMap.getCenter();
			mapCenter.value = [center.lat, center.lng];
		});
		customMap.on("idle", syncCustomOverlays);
	} catch {
		fallbackToSatellite();
	}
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
	if (renderer.value === "custom") void initializeCustomMap();
	mapCanvas.value.addEventListener("pointerdown", handlePointerDown, true);
	mapCanvas.value.addEventListener("pointermove", handlePointerMove, true);
	mapCanvas.value.addEventListener("pointerup", handlePointerEnd, true);
	mapCanvas.value.addEventListener("pointercancel", handlePointerEnd, true);
	if (typeof ResizeObserver !== "undefined") {
		resizeObserver = new ResizeObserver(() => {
			mapInstance?.invalidateSize({ pan: false, debounceMoveend: true });
			customMap?.resize();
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
	customMap?.remove();
	customMap = null;
	customProtocol?.();
	customProtocol = null;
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
