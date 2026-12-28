import assert from "node:assert/strict";
import test from "node:test";
import { resolveArchiveUrl } from "../app/cartography/archive.ts";

const layers = [
	"water", "coastline", "waterways", "landuse", "roads", "rail", "settlements",
	"buildings", "churches", "boundaries", "place_labels", "street_labels", "church_labels",
];
const pointer = {
	schema_version: 1,
	version: "nl-20261226",
	manifest: "/maps/manifests/nl-20261226.json",
	archive: "/maps/tiles/nl-20261226.pmtiles",
	sha256: "a".repeat(64),
	size_bytes: 1234,
};
const versionManifest = {
	schema_version: 1,
	version: pointer.version,
	archive: {
		path: pointer.archive,
		content_type: "application/vnd.pmtiles",
		size_bytes: pointer.size_bytes,
		sha256: pointer.sha256,
	},
	tile_schema: { version: "1.0.0", layers },
};

function response(body, status = 200) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test("resolves compatible active and version manifests without downloading tiles", async () => {
	const requests = [];
	const url = await resolveArchiveUrl("", "https://maps.example.test/maps/manifests/active.json", async (input, options) => {
		requests.push({ url: String(input), options });
		return response(String(input).endsWith("active.json") ? pointer : versionManifest);
	});
	assert.equal(url, "https://maps.example.test/maps/tiles/nl-20261226.pmtiles");
	assert.deepEqual(requests.map(({ url: requestUrl }) => requestUrl), [
		"https://maps.example.test/maps/manifests/active.json",
		"https://maps.example.test/maps/manifests/nl-20261226.json",
	]);
	assert.equal(requests[0].options.cache, "no-store");
	assert.equal(requests[1].options.cache, "force-cache");
	assert.equal(requests.every(({ options }) => options.signal instanceof AbortSignal), true);
});

test("keeps direct local archive URLs and rejects incompatible manifests", async () => {
	assert.equal(
		await resolveArchiveUrl("http://127.0.0.1:8088/netherlands.pmtiles", "", async () => {
			throw new Error("direct archive URLs must not fetch a manifest");
		}),
		"http://127.0.0.1:8088/netherlands.pmtiles",
	);
	await assert.rejects(
		resolveArchiveUrl("", "https://maps.example.test/active.json", async () => response({ ...pointer, schema_version: 2 })),
		/actieve kaartmanifest.*ongeldig/i,
	);
});

test("rejects cross-origin archive pointers instead of substituting a provider", async () => {
	await assert.rejects(resolveArchiveUrl("", "https://maps.example.test/maps/active.json", async (input) => {
		return response(String(input).endsWith("active.json")
			? { ...pointer, manifest: "https://untrusted.example/manifest.json" }
			: versionManifest);
	}), /andere kaartserver/i);
	await assert.rejects(resolveArchiveUrl("", "https://maps.example.test/maps/active.json", async (input) => {
		return response(String(input).endsWith("active.json")
			? { ...pointer, archive: "https://untrusted.example/tiles.pmtiles" }
			: { ...versionManifest, archive: { ...versionManifest.archive, path: "https://untrusted.example/tiles.pmtiles" } });
	}), /ongeldig archiefpad/i);
});
