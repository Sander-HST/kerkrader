import type { LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

export const hintGroups = {
	places: ["hint-places"],
	boundaries: ["hint-boundaries"],
	streets: ["hint-streets"],
	churches: ["hint-church-fill", "hint-church-line", "hint-church-point"],
	churchNames: ["hint-church-names"],
} as const;

export type HintGroup = keyof typeof hintGroups;

type VisibilityMap = Pick<MapLibreMap, "getLayer" | "setLayoutProperty">;
type LabelMap = Pick<MapLibreMap, "getLayer" | "removeLayer">;

export const labelGroups: HintGroup[] = ["places", "streets", "churchNames"];

export function disableLabelLayers(map: LabelMap): void {
	for (const group of labelGroups) {
		for (const id of hintGroups[group]) {
			if (map.getLayer(id)) map.removeLayer(id);
		}
	}
}

export function isGlyphLoadError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /glyph|font/i.test(message);
}

export function setHintVisibility(map: VisibilityMap, group: HintGroup, visible: boolean) {
	for (const id of hintGroups[group]) {
		if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
	}
}

const source = "geography";
const hidden = { visibility: "none" as const };
const text = {
	"text-field": ["get", "name"] as ["get", "name"],
	"text-font": ["Noto Serif Regular"],
	"text-size": 13,
};
const textPaint = { "text-color": "#544a3b", "text-halo-color": "#f4ecd8", "text-halo-width": 1.2 };

export function createAtlasStyle(archiveUrl: string, glyphsUrl = ""): StyleSpecification {
	const layers: LayerSpecification[] = [
		{ id: "paper", type: "background", paint: { "background-color": "#ede3ca" } },
		{ id: "landuse", type: "fill", source, "source-layer": "landuse", paint: { "fill-color": "#b9c6a4", "fill-opacity": 0.62 } },
		{ id: "settlements", type: "fill", source, "source-layer": "settlements", paint: { "fill-color": "#ddcfb5", "fill-opacity": 0.65 } },
		{ id: "water", type: "fill", source, "source-layer": "water", paint: { "fill-color": "#a9c5c6" } },
		{ id: "waterways", type: "line", source, "source-layer": "waterways", paint: { "line-color": "#8fadaf", "line-width": 1 } },
		{ id: "coastline", type: "line", source, "source-layer": "coastline", paint: { "line-color": "#849e9d", "line-width": 0.8 } },
		{ id: "roads", type: "line", source, "source-layer": "roads", paint: { "line-color": "#ac9880", "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.3, 16, 2] } },
		{ id: "rail", type: "line", source, "source-layer": "rail", paint: { "line-color": "#827d6e", "line-width": 0.8, "line-dasharray": [3, 2] } },
		{ id: "buildings", type: "fill", source, "source-layer": "buildings", paint: { "fill-color": "#c2b19b", "fill-outline-color": "#a89781" } },
		{ id: "church-base", type: "fill", source, "source-layer": "churches", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#c2b19b", "fill-outline-color": "#a89781" } },
		{ id: "hint-boundaries", type: "line", source, "source-layer": "boundaries", layout: hidden, paint: { "line-color": "#a87870", "line-width": 1, "line-dasharray": [3, 3] } },
		{ id: "hint-church-fill", type: "fill", source, "source-layer": "churches", filter: ["==", ["geometry-type"], "Polygon"], layout: hidden, paint: { "fill-color": "#8e5c4d", "fill-outline-color": "#633e34" } },
		{ id: "hint-church-line", type: "line", source, "source-layer": "churches", filter: ["==", ["geometry-type"], "LineString"], layout: hidden, paint: { "line-color": "#8e5c4d", "line-width": 3 } },
		{ id: "hint-church-point", type: "circle", source, "source-layer": "churches", filter: ["==", ["geometry-type"], "Point"], layout: hidden, paint: { "circle-radius": 4, "circle-color": "#8e5c4d", "circle-stroke-color": "#f4ecd8", "circle-stroke-width": 1 } },
	];
	if (glyphsUrl) {
		layers.push(
			{ id: "hint-places", type: "symbol", source, "source-layer": "place_labels", layout: { ...hidden, ...text }, paint: textPaint },
			{ id: "hint-streets", type: "symbol", source, "source-layer": "street_labels", layout: { ...hidden, ...text, "symbol-placement": "line", "text-size": 11 }, paint: textPaint },
			{ id: "hint-church-names", type: "symbol", source, "source-layer": "church_labels", layout: { ...hidden, ...text, "text-size": 12 }, paint: textPaint },
		);
	}
	return {
		version: 8,
		name: "Historische atlas",
		...(glyphsUrl ? { glyphs: glyphsUrl } : {}),
		sources: {
			[source]: {
				type: "vector",
				url: `pmtiles://${archiveUrl}`,
				attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap-bijdragers</a>',
			},
		},
		layers,
	};
}
