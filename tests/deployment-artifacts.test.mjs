import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const publicDir = new URL("../.output/static/public/", import.meta.url);
const lambdaDir = pathToFileURL(`${resolve(process.env.LAMBDA_ARTIFACT_DIR || ".output/lambda/server")}/`);
const lambdaEntry = new URL("index.mjs", lambdaDir);
const privateBuildMarker = "kerkrader-private-build-marker-41";

async function filesUnder(directory) {
	const result = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) result.push(...await filesUnder(path));
		else if (entry.isFile()) result.push(path);
	}
	return result;
}

test("static deployment contains public admin shells, not the private build marker or API output", async () => {
	for (const path of [
		"index.html",
		"200.html",
		"admin/index.html",
		"admin/inloggen/index.html",
		"admin/uitdagingen/index.html",
		"admin/kerken/index.html",
		"admin/kerken/nieuw/index.html",
	]) {
		const html = await readFile(new URL(path, publicDir), "utf8");
		assert.match(html, /<!DOCTYPE html>/i, path);
		if (path.startsWith("admin/") && path !== "admin/inloggen/index.html") {
			assert.match(html, /Beheersessie controleren/, path);
		}
	}
	for (const file of await filesUnder(publicDir.pathname)) {
		assert.doesNotMatch(file.slice(publicDir.pathname.length), /^api\//);
		assert.equal((await readFile(file)).includes(privateBuildMarker), false, file);
	}
});

test("packaged Sharp loads and processes an image on Linux x86_64", async () => {
	assert.equal(process.platform, "linux");
	assert.equal(process.arch, "x64");
	const { default: sharp } = await import(new URL("node_modules/sharp/dist/index.mjs", lambdaDir));
	const image = await sharp({ create: { width: 4, height: 3, channels: 3, background: "#123456" } }).webp().toBuffer();
	const metadata = await sharp(image).metadata();
	assert.equal(metadata.format, "webp");
	assert.equal(metadata.width, 4);
	assert.equal(metadata.height, 3);
});

function httpEvent(method, path, body = "", isBase64Encoded = false) {
	return {
		version: "2.0",
		routeKey: "$default",
		rawPath: path,
		rawQueryString: "",
		headers: { host: "example.test", "content-type": "image/webp" },
		requestContext: {
			accountId: "123456789012",
			apiId: "example",
			domainName: "example.test",
			domainPrefix: "example",
			http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
			requestId: "test-request",
			routeKey: "$default",
			stage: "$default",
			time: "01/Jan/2026:00:00:00 +0000",
			timeEpoch: 1767225600000,
		},
		body,
		isBase64Encoded,
	};
}

test("packaged Lambda handles HTTP API v2 and rejects an unauthenticated binary upload", async () => {
	process.env.NUXT_APP_SECRET = "test-only-session-secret-at-least-32-characters";
	process.env.NUXT_APP_URL = "https://example.test";
	const { handler } = await import(lambdaEntry.href);
	const health = await handler(httpEvent("GET", "/api/health"), {});
	assert.equal(health.statusCode, 200);
	assert.deepEqual(JSON.parse(health.body), { status: "ok" });

	const event = httpEvent("POST", "/api/admin/churches/example/photos", Buffer.alloc(3 * 1024 * 1024, 0xa5).toString("base64"), true);
	event.headers["x-photo-metadata"] = "a".repeat(8192);
	event.headers.cookie = "session=" + "a".repeat(4096);
	assert.ok(Buffer.byteLength(JSON.stringify(event)) < 6 * 1024 * 1024);
	const response = await handler(event, {});
	assert.equal(response.statusCode, 401);
});
