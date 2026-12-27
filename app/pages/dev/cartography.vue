<script setup lang="ts">
import type { Map as MapLibreMap } from "maplibre-gl";
import { createAtlasStyle, hintGroups, setHintVisibility, type HintGroup } from "~/cartography/style";

const archiveUrl = useRuntimeConfig().public.cartographyArchiveUrl;
useHead({ title: "Historische kaartenwerkplaats", htmlAttrs: { lang: "nl" } });
const container = ref<HTMLElement | null>(null);
const error = ref("");
const zoom = ref(7);
const hints = reactive<Record<HintGroup, boolean>>({
	places: false, boundaries: false, streets: false, churches: false, churchNames: false,
});
const labels: Record<HintGroup, string> = {
	places: "Plaatsnamen", boundaries: "Gemeente- en andere grenzen", streets: "Straatnamen",
	churches: "Kerken benadrukken", churchNames: "Kerknamen",
};
const locations = [
	{ name: "Nederland", center: [5.3, 52.15] as [number, number], zoom: 7 },
	{ name: "Amsterdam", center: [4.9, 52.37] as [number, number], zoom: 14 },
	{ name: "Landelijk Friesland", center: [5.7, 53] as [number, number], zoom: 12 },
	{ name: "Terschelling", center: [5.216, 53.39] as [number, number], zoom: 12 },
	{ name: "Limburg", center: [5.6909, 50.8514] as [number, number], zoom: 14 },
];
let map: MapLibreMap | undefined;
let disposed = false;
let removeProtocol: (() => void) | undefined;

function applyHints() {
	if (!map?.getStyle()?.layers) return;
	for (const group of Object.keys(hintGroups) as HintGroup[]) setHintVisibility(map, group, hints[group]);
}

function retry() {
	if (!map || !archiveUrl) {
		window.location.reload();
		return;
	}
	error.value = "";
	map.setStyle(createAtlasStyle(archiveUrl));
}

function goToLocation(event: Event) {
	const location = locations[Number((event.target as HTMLSelectElement).value)];
	if (location) map?.jumpTo(location);
}

onMounted(async () => {
	if (!archiveUrl) {
		error.value = "Geen kaartarchief ingesteld. Stel NUXT_PUBLIC_CARTOGRAPHY_ARCHIVE_URL in en herstart de ontwikkelserver.";
		return;
	}
	try {
		const [maplibre, pmtiles] = await Promise.all([import("maplibre-gl"), import("pmtiles"), import("maplibre-gl/dist/maplibre-gl.css")]);
		if (disposed || !container.value) return;
		const protocol = new pmtiles.Protocol();
		maplibre.addProtocol("pmtiles", protocol.tile);
		removeProtocol = () => maplibre.removeProtocol("pmtiles");
		map = new maplibre.Map({
			container: container.value,
			style: createAtlasStyle(archiveUrl),
			center: locations[0]!.center,
			zoom: 7,
			attributionControl: { compact: false },
		});
		map.addControl(new maplibre.NavigationControl(), "top-right");
		map.on("zoom", () => { if (map) zoom.value = map.getZoom(); });
		map.on("style.load", applyHints);
		map.on("error", (event) => {
			error.value = `Kaart, tegels of lettertypen laden niet: ${event.error?.message || "onbekende fout"}. Controleer het archief, bereikverzoeken en netwerk.`;
		});
	} catch (cause) {
		error.value = `De kaart kon niet worden gestart. Controleer of WebGL beschikbaar is. ${cause instanceof Error ? cause.message : ""}`;
	}
});

onBeforeUnmount(() => {
	disposed = true;
	map?.remove();
	removeProtocol?.();
});
</script>

<template>
	<main class="playground">
		<header>
			<h1>Historische kaartenwerkplaats</h1>
			<p>Experimentele kaart met huidige OpenStreetMap-gegevens. Aanwijzingen hebben geen invloed op het spel.</p>
		</header>
		<div class="controls">
			<fieldset>
				<legend>Kaartaanwijzingen</legend>
				<label v-for="group in (Object.keys(hintGroups) as HintGroup[])" :key="group">
					<input v-model="hints[group]" type="checkbox" @change="applyHints">
					{{ labels[group] }}
				</label>
			</fieldset>
			<label>Voorbeeldlocatie
				<select @change="goToLocation">
					<option v-for="(location, index) in locations" :key="location.name" :value="index">{{ location.name }}</option>
				</select>
			</label>
			<p>Stijl: Historische atlas · Zoom: {{ zoom.toFixed(1) }}</p>
		</div>
		<div v-if="error" class="error" role="alert">
			{{ error }} <button type="button" @click="retry">Opnieuw proberen</button>
		</div>
		<div ref="container" class="map" aria-label="Experimentele historische kaart" />
		<p class="attribution">Kaartgegevens © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-bijdragers</a> · Lettertypen: Noto Serif (SIL Open Font License)</p>
	</main>
</template>

<style scoped>
.playground { max-width: 1200px; margin: auto; padding: 1rem; color: #3e352a; }
h1 { font-family: Georgia, serif; font-size: 1.8rem; }
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; margin: 1rem 0; }
fieldset { display: flex; flex-wrap: wrap; gap: .75rem; border: 1px solid #aa9980; padding: .5rem; }
label { display: inline-flex; align-items: center; gap: .35rem; }
select, button { border: 1px solid #806d59; padding: .35rem; background: #fffaf0; }
.map { width: 100%; height: min(70vh, 700px); min-height: 350px; background: #ede3ca; }
.error { background: #fff0e8; border: 1px solid #a34a34; padding: .75rem; margin-bottom: .75rem; }
.attribution { font-size: .8rem; }
</style>
