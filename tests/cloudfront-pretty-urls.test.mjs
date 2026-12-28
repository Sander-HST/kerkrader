import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = readFileSync(new URL("../infra/cloudfront-pretty-urls.js", import.meta.url), "utf8");
const handler = runInNewContext(`${source}\nhandler`);

test("static routes and church editor deep links resolve to public shells", () => {
	for (const [uri, expected] of [
		["/", "/index.html"],
		["/raad", "/raad/index.html"],
		["/admin", "/admin/index.html"],
		["/admin/kerken", "/admin/kerken/index.html"],
		["/admin/kerken/", "/admin/kerken/index.html"],
		["/admin/kerken/nieuw", "/admin/kerken/nieuw/index.html"],
		["/admin/kerken/church_123-abc/", "/200.html"],
		["/admin/uitdagingen", "/admin/uitdagingen/index.html"],
		["/_nuxt/app.js", "/_nuxt/app.js"],
		["/admin/kerken/photo.webp", "/admin/kerken/photo.webp"],
		["/admin/kerken/abc/extra", "/admin/kerken/abc/extra/index.html"],
	]) {
		const request = { uri, querystring: { version: { value: "2" } }, headers: { host: { value: "example.test" } } };
		assert.equal(handler({ request }), request);
		assert.equal(request.uri, expected, uri);
		assert.equal(request.querystring.version.value, "2");
		assert.equal(request.headers.host.value, "example.test");
	}
});

test("API, media and map boundaries are never rewritten", () => {
	for (const uri of ["/api", "/api/admin/churches", "/media", "/media/churches/opaque", "/maps", "/maps/tiles/opaque", "/maps/active.json"]) {
		const request = { uri };
		assert.equal(handler({ request }).uri, uri);
	}
});
