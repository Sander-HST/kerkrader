<template>
	<div class="results-map">
		<div ref="canvas" class="results-map__canvas" role="region" aria-label="Kaart met gokken en juiste locaties" />
		<div v-if="notice" class="results-map__notice">
			<p role="status">{{ notice }}</p>
			<button class="button button--secondary" type="button" :disabled="loading" @click="initialize">
				Kaart opnieuw proberen
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { CompletedRound } from "../game/resultPresentation";
import { resolveArchiveUrl } from "../cartography/archive";
import { createAtlasStyle, disableLabelLayers, isGlyphLoadError } from "../cartography/style";

const props = defineProps<{ rounds: CompletedRound[]; selected: number | null }>();
const config = useRuntimeConfig();
const canvas = ref<HTMLElement | null>(null);
const notice = ref("");
const loading = ref(false);
const colors = ["#9a4935", "#285f78", "#6a4b86", "#80621a", "#316a46"];
let map: import("maplibre-gl").Map | null = null;
let markers: import("maplibre-gl").Marker[] = [];
let removeProtocol: (() => void) | null = null;
let observer: ResizeObserver | null = null;
let disposed = false;

function coordinates(lat: number, lng: number): [number, number] {
	return [lng, Math.max(-85, Math.min(85, lat))];
}

function draw(): void {
	if (!map || !map.getSource("results-lines") || !maplibreModule) return;
	markers.forEach((marker) => marker.remove());
	markers = [];
	const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const bounds: [number, number][] = [];
	for (const [index, round] of props.rounds.entries()) {
		const answer = coordinates(round.result.correctCoordinates.lat, round.result.correctCoordinates.lng);
		const guess = coordinates(round.guess.lat, round.guess.lng);
		guess[0] += 360 * Math.round((answer[0] - guess[0]) / 360);
		const active = props.selected === null || props.selected === index;
		if (active) bounds.push(guess, answer);
		features.push({
			type: "Feature",
			properties: { color: colors[index % colors.length], active },
			geometry: { type: "LineString", coordinates: [guess, answer] },
		});
		for (const [kind, point] of [["guess", guess], ["answer", answer]] as const) {
			const element = document.createElement("span");
			element.className = `results-map__marker results-map__marker--${kind}${active ? "" : " is-muted"}`;
			element.style.setProperty("--round-color", colors[index % colors.length]!);
			element.style.zIndex = active ? "1" : "0";
			element.textContent = String(index + 1);
			element.setAttribute("aria-hidden", "true");
			markers.push(new maplibreModule.Marker({
				element,
				offset: kind === "guess" ? [-9, 0] : [9, 0],
			}).setLngLat(point).addTo(map));
		}
	}
	const source = map.getSource("results-lines") as import("maplibre-gl").GeoJSONSource | undefined;
	source?.setData({ type: "FeatureCollection", features });
	if (bounds.length) {
		const longitudes = bounds.map((point) => point[0]);
		const latitudes = bounds.map((point) => point[1]);
		map.fitBounds(
			[[Math.min(...longitudes), Math.min(...latitudes)], [Math.max(...longitudes), Math.max(...latitudes)]],
			{ padding: 45, maxZoom: 13, duration: 0 },
		);
	}
}

let maplibreModule: typeof import("maplibre-gl") | null = null;

async function initialize(): Promise<void> {
	if (loading.value || !canvas.value) return;
	loading.value = true;
	notice.value = "";
	map?.remove();
	map = null;
	removeProtocol?.();
	removeProtocol = null;
	try {
		const archive = await resolveArchiveUrl(
			config.public.cartographyArchiveUrl,
			config.public.cartographyManifestUrl || (import.meta.dev ? "" : "/maps/manifests/active.json"),
		);
		const [maplibre, pmtiles] = await Promise.all([
			import("maplibre-gl"), import("pmtiles"), import("maplibre-gl/dist/maplibre-gl.css"),
		]);
		if (disposed || !canvas.value) return;
		maplibreModule = maplibre;
		const protocol = new pmtiles.Protocol();
		maplibre.addProtocol("pmtiles", protocol.tile);
		removeProtocol = () => maplibre.removeProtocol("pmtiles");
		map = new maplibre.Map({
			container: canvas.value,
			style: createAtlasStyle(archive, config.public.cartographyGlyphsUrl),
			center: [5.2913, 52.1326],
			zoom: 7,
			minZoom: 1,
			maxZoom: 19,
			attributionControl: { compact: false },
		});
		map.addControl(new maplibre.NavigationControl(), "top-right");
		map.on("load", () => {
			if (!map) return;
			map.addSource("results-lines", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
			map.addLayer({
				id: "results-lines",
				type: "line",
				source: "results-lines",
				paint: {
					"line-color": ["get", "color"],
					"line-width": 3,
					"line-opacity": ["case", ["get", "active"], 1, 0.25],
				},
			});
			draw();
			loading.value = false;
		});
		map.on("error", (event) => {
			if (map && isGlyphLoadError(event.error)) disableLabelLayers(map);
			else {
				notice.value = "De historische kaart kon niet worden geladen. De rondes blijven hieronder beschikbaar.";
				loading.value = false;
			}
		});
	} catch {
		notice.value = "De historische kaart kon niet worden geladen. De rondes blijven hieronder beschikbaar.";
		loading.value = false;
	}
}

watch(() => [props.rounds, props.selected], draw);
onMounted(() => {
	void initialize();
	if (canvas.value && typeof ResizeObserver !== "undefined") {
		observer = new ResizeObserver(() => map?.resize());
		observer.observe(canvas.value);
	}
});
onUnmounted(() => {
	disposed = true;
	observer?.disconnect();
	map?.remove();
	removeProtocol?.();
});
</script>

<style scoped>
.results-map { position: relative; margin: 1rem 0; }
.results-map__canvas { height: clamp(20rem, 55vw, 32rem); background: #ede3ca; }
.results-map__notice { padding: 1rem; background: #f5f2e9; }
.results-map :deep(.results-map__marker) {
	display: grid;
	place-items: center;
	width: 27px;
	height: 27px;
	border: 3px solid var(--round-color);
	border-radius: 50%;
	background: #fff9eb;
	color: #211d18;
	font-weight: 700;
	font-size: 13px;
}
.results-map :deep(.results-map__marker--answer) {
	border-radius: 3px;
	background: var(--round-color);
	color: white;
}
.results-map :deep(.is-muted) { opacity: 0.35; }
</style>
