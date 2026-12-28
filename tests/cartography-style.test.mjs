import assert from "node:assert/strict";
import test from "node:test";
import { createAtlasStyle, disableLabelLayers, hintGroups, isGlyphLoadError, labelGroups, setHintVisibility } from "../app/cartography/style.ts";

test("atlas uses one archive and starts with all independent hints hidden", () => {
	const style = createAtlasStyle(
		"http://localhost:8088/netherlands.pmtiles",
		"http://localhost:8088/fonts/{fontstack}/{range}.pbf",
	);
	assert.deepEqual(Object.keys(style.sources), ["geography"]);
	assert.equal(style.sources.geography.url, "pmtiles://http://localhost:8088/netherlands.pmtiles");
	assert.equal(style.glyphs, "http://localhost:8088/fonts/{fontstack}/{range}.pbf");
	const ids = Object.values(hintGroups).flat();
	assert.equal(new Set(ids).size, ids.length);
	for (const id of ids) {
		const layer = style.layers.find((item) => item.id === id);
		assert.ok(layer, id);
		assert.equal(layer.layout.visibility, "none");
		assert.equal(layer.source, "geography");
	}
});

test("atlas omits text layers and glyph requests unless a glyph endpoint is configured", () => {
	const style = createAtlasStyle("http://localhost:8088/netherlands.pmtiles");
	assert.equal(style.glyphs, undefined);
	for (const group of labelGroups) {
		for (const id of hintGroups[group]) {
			assert.equal(style.layers.some((layer) => layer.id === id), false);
		}
	}
	assert.ok(style.layers.some((layer) => layer.id === "hint-boundaries"));
	assert.ok(style.layers.some((layer) => layer.id === "hint-church-fill"));
});

test("switching a hint only changes its existing layers", () => {
	const calls = [];
	const map = {
		getLayer: (id) => id !== "hint-church-line",
		setLayoutProperty: (...args) => calls.push(args),
	};
	setHintVisibility(map, "churches", true);
	assert.deepEqual(calls, [
		["hint-church-fill", "visibility", "visible"],
		["hint-church-point", "visibility", "visible"],
	]);
	calls.length = 0;
	setHintVisibility(map, "places", false);
	assert.deepEqual(calls, [["hint-places", "visibility", "none"]]);
});

test("unavailable glyphs remove optional text layers without affecting map layers", () => {
	const removed = [];
	const layers = new Set([...Object.values(hintGroups).flat()]);
	const map = {
		getLayer: (id) => layers.has(id),
		removeLayer: (id) => { removed.push(id); layers.delete(id); },
	};
	disableLabelLayers(map);
	assert.deepEqual(removed, labelGroups.flatMap((group) => hintGroups[group]));
	assert.equal(layers.has("hint-boundaries"), true);
	assert.equal(isGlyphLoadError(new Error("Failed to load glyph range")), true);
	assert.equal(isGlyphLoadError(new Error("Tile request failed")), false);
});
