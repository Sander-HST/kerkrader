import assert from "node:assert/strict";
import test from "node:test";
import { createAtlasStyle, hintGroups, setHintVisibility } from "../app/cartography/style.ts";

test("atlas uses one archive and starts with all independent hints hidden", () => {
	const style = createAtlasStyle("http://localhost:8088/netherlands.pmtiles");
	assert.deepEqual(Object.keys(style.sources), ["geography"]);
	assert.equal(style.sources.geography.url, "pmtiles://http://localhost:8088/netherlands.pmtiles");
	const ids = Object.values(hintGroups).flat();
	assert.equal(new Set(ids).size, ids.length);
	for (const id of ids) {
		const layer = style.layers.find((item) => item.id === id);
		assert.ok(layer, id);
		assert.equal(layer.layout.visibility, "none");
		assert.equal(layer.source, "geography");
	}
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
