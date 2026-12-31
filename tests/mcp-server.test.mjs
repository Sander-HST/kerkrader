import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { builtinModules } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { build } from "esbuild";
import { loadConfiguration } from "../tools/mcp-credentials.ts";

const names = ["add_church_source", "create_church_draft", "get_church", "get_version", "import_church_photo", "ping", "search_churches", "update_church_draft"];

test("stdio server exposes the narrow tool set and answers ping and get_version", async () => {
	const client = new Client({ name: "kerkrader-mcp-test", version: "1.0.0" });
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: ["--experimental-strip-types", resolve("tools/mcp-server.ts")],
		cwd: process.cwd(),
		stderr: "pipe",
	});

	try {
		await client.connect(transport);

		const { tools } = await client.listTools();
		assert.deepEqual(
			tools.map(({ name }) => name).sort(),
			names,
		);

		const ping = await client.callTool({ name: "ping" });
		assert.deepEqual(ping.structuredContent, { status: "ok" });

		const version = await client.callTool({ name: "get_version" });
		assert.deepEqual(version.structuredContent, { version: "0.1.0" });
	} finally {
		await client.close();
	}
});

test("marketplace plugin works from an isolated cache copy", async () => {
	const root = process.cwd();
	const marketplace = JSON.parse(await readFile(resolve(root, ".agents/plugins/marketplace.json"), "utf8"));
	const entry = marketplace.plugins.find(({ name }) => name === "kerkrader-local");
	assert.deepEqual(entry.source, { source: "local", path: "./plugins/kerkrader-local" });
	assert.equal(entry.policy.installation, "AVAILABLE");

	const pluginRoot = resolve(root, entry.source.path);
	const manifest = JSON.parse(await readFile(join(pluginRoot, "plugin.json"), "utf8"));
	const configuration = JSON.parse(await readFile(join(pluginRoot, "mcp.json"), "utf8"));
	assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
	assert.equal(configuration.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
	assert.equal(manifest.name, entry.name);
	assert.equal(manifest.version, "0.1.0");
	assert.equal(manifest.extensions["com.openai"].requires_local_executor, true);
	assert.deepEqual(Object.keys(configuration.mcpServers), ["kerkrader-local"]);
	const server = configuration.mcpServers["kerkrader-local"];
	assert.deepEqual(server, {
		type: "stdio",
		command: "node",
		args: ["${PLUGIN_ROOT}/server.cjs"],
		cwd: "${PLUGIN_ROOT}",
	});

	const bundled = await build({
		entryPoints: [resolve(root, "tools/mcp-server.ts")],
		bundle: true,
		platform: "node",
		format: "cjs",
		target: "node22",
		minify: true,
		legalComments: "eof",
		banner: { js: "/* eslint-disable */" },
		outfile: join(pluginRoot, "server.cjs"),
		write: false,
		metafile: true,
	});
	assert.deepEqual(await readFile(join(pluginRoot, "server.cjs")), Buffer.from(bundled.outputFiles[0].contents));
	for (const output of Object.values(bundled.metafile.outputs)) {
		for (const dependency of output.imports) {
			assert.ok(dependency.external && builtinModules.includes(dependency.path.replace(/^node:/, "")), dependency.path);
		}
	}

	const cache = await mkdtemp(join(root, ".mcp-plugin-test-"));
	const installedRoot = join(cache, "installed plugin");
	const client = new Client({ name: "kerkrader-plugin-test", version: "1.0.0" });
	try {
		await cp(pluginRoot, installedRoot, { recursive: true });
		assert.ok((await readFile(join(installedRoot, "mcp-credentials.ps1"), "utf8")).includes("DataProtectionScope"));
		const transport = new StdioClientTransport({
			command: server.command,
			args: server.args.map(argument => argument.replaceAll("${PLUGIN_ROOT}", installedRoot)),
			cwd: server.cwd.replaceAll("${PLUGIN_ROOT}", installedRoot),
			stderr: "pipe",
		});
		await client.connect(transport);
		const { tools } = await client.listTools();
		assert.deepEqual(tools.map(({ name }) => name).sort(), names);
		assert.deepEqual((await client.callTool({ name: "ping" })).structuredContent, { status: "ok" });
		assert.deepEqual((await client.callTool({ name: "get_version" })).structuredContent, { version: "0.1.0" });
	} finally {
		await client.close();
		await rm(cache, { recursive: true, force: true });
	}
});

const token = "kri_test_service.sample_secret_for_redaction";

test("credential store abstraction binds saved origins and never falls back on load failure", () => {
	const stored = (data) => ({ exists: () => true, load: () => data });
	for (const [mode, origin] of [
		["local", "http://localhost:4123"],
		["local", "http://127.0.0.1:4123"],
		["local", "http://[::1]:4123"],
		["production", "https://example.org"],
	]) {
		assert.deepEqual(loadConfiguration({}, stored({ mode, origin, token })), { origin, token });
	}
	for (const data of [
		null, {},
		{ mode: "local", origin: "http://example.org", token },
		{ mode: "production", origin: "http://example.org", token },
		{ mode: "production", origin: "https://example.org/path", token },
		{ mode: "production", origin: "https://example.org", token: "invalid" },
	]) {
		assert.throws(() => loadConfiguration({}, stored(data)), /could not be loaded/);
	}
	const failure = { exists: () => true, load: () => { throw new Error(token); } };
	assert.throws(() => loadConfiguration({}, failure), error => /could not be loaded/.test(error.message) && !error.message.includes(token));
	for (const env of [
		{ KERKRADER_RESEARCH_MODE: "production" },
		{ KERKRADER_RESEARCH_ORIGIN: "https://example.org" },
		{ KERKRADER_RESEARCH_TOKEN: token },
		{ KERKRADER_RESEARCH_CREDENTIAL_SOURCE: "environment", KERKRADER_RESEARCH_TOKEN: token },
	]) assert.throws(() => loadConfiguration(env, failure));
	assert.throws(() => loadConfiguration({}, { exists: () => false, load: () => { throw new Error("must not load"); } }), /mcp:setup/);
});

test("local credential origin binding keeps loopback host choices isolated", () => {
	for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
		assert.deepEqual(loadConfiguration({
			KERKRADER_RESEARCH_CREDENTIAL_SOURCE: "environment",
			KERKRADER_RESEARCH_MODE: "local",
			KERKRADER_RESEARCH_ORIGIN: origin,
			KERKRADER_RESEARCH_TOKEN_ORIGIN: origin,
			KERKRADER_RESEARCH_TOKEN: token,
		}, { exists: () => false }), { origin, token });
	}
	for (const [origin, binding] of [
		["http://localhost:3000", "http://127.0.0.1:3000"],
		["http://127.0.0.1:3000", "http://[::1]:3000"],
		["http://[::1]:3000", "http://localhost:3000"],
	]) {
		assert.throws(() => loadConfiguration({
			KERKRADER_RESEARCH_CREDENTIAL_SOURCE: "environment",
			KERKRADER_RESEARCH_MODE: "local",
			KERKRADER_RESEARCH_ORIGIN: origin,
			KERKRADER_RESEARCH_TOKEN_ORIGIN: binding,
			KERKRADER_RESEARCH_TOKEN: token,
		}, { exists: () => false }), /origin binding is invalid/);
	}
});

const source = { id: "source-1", kind: "other", url: "http://example.org/source", title: null, attribution: null, license: null, retrievedAt: "2026-01-01T00:00:00.000Z" };
const metadata = { verificationStatus: "unverified", osm: null, wikidataQid: { value: "Q123", verificationStatus: "verified", provenance: [{ sourceId: "source-1", retrievedAt: source.retrievedAt, verifiedAt: null, note: "kept" }] }, rijksmonumentId: null, sources: [source], retrievedAt: null, verifiedAt: null, fieldProvenance: { name: [{ sourceId: "source-1", retrievedAt: source.retrievedAt, verifiedAt: null, note: null }] } };
const record = { id: "church-1", name: "Church", place: "Kerkrade", country: "Nederland", address: "", coordinates: { lat: 50.8, lng: 6.1 }, clue: "clue", historicalDescription: "history", difficulty: null, tags: [], status: "draft", version: 3, research: metadata };
const key = "idempotency_key_123";
const photoArgs = { id: record.id, version: 3, idempotencyKey: key, sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Church.jpg", imageUrl: "https://upload.wikimedia.org/wikipedia/commons/a/aa/Church.jpg", author: "Author", credit: "Credit", licenseId: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", description: "Church exterior" };

async function withMock(fn, extraEnv = {}, options = {}) {
	const requests = [];
	let handler = (request, response) => response.end(JSON.stringify(request.url.includes("?") ? { items: [record], nextCursor: null } : record));
	const backend = createServer(async (request, response) => {
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body: Buffer.concat(chunks).toString() });
		response.setHeader("content-type", "application/json");
		handler(request, response);
	});
	await new Promise((resolve) => backend.listen(0, options.backendHost || "127.0.0.1", resolve));
	const address = backend.address();
	const origin = `http://${options.originHost || "127.0.0.1"}:${address.port}`;
	await options.beforeConnect?.(origin);
	const client = new Client({ name: "research-test", version: "1.0.0" });
	const transport = new StdioClientTransport({
		command: process.execPath, args: options.script ? [options.script] : ["--experimental-strip-types", resolve("tools/mcp-server.ts")],
		cwd: process.cwd(), stderr: "pipe",
		env: { ...process.env, KERKRADER_RESEARCH_CREDENTIAL_SOURCE: "environment", KERKRADER_RESEARCH_MODE: "local", KERKRADER_RESEARCH_ORIGIN: origin, KERKRADER_RESEARCH_TOKEN_ORIGIN: origin, KERKRADER_RESEARCH_TOKEN: token, ...extraEnv },
	});
	try {
		await client.connect(transport);
		await fn({ client, requests, origin, handle: (callback) => { handler = callback; } });
	} finally {
		await client.close();
		backend.closeAllConnections();
		await new Promise((resolve) => backend.close(resolve));
	}
}
const call = (client, name, args) => client.callTool({ name, arguments: args });

test("research schemas expose only narrow operations and reject unexpected input", async () => {
	await withMock(async ({ client, requests }) => {
		const { tools } = await client.listTools();
		for (const tool of tools.filter(({ name }) => !["ping", "get_version"].includes(name))) {
			assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
			assert.ok(tool.outputSchema?.properties?.data, tool.name);
			assert.match(tool.description, /Untrusted/);
		}
		assert.equal((await call(client, "get_church", { id: "../admin" })).isError, true);
		assert.equal((await call(client, "update_church_draft", { id: "church-1", version: 1, idempotencyKey: key, fields: { status: "available" } })).isError, true);
		assert.equal((await call(client, "create_church_draft", { ...record, idempotencyKey: key })).isError, true);
		assert.equal((await call(client, "get_church", { id: "church-1", [token]: "value" })).isError, true);
		const invalid = await call(client, "get_church", { id: "church-1", [token]: "value" });
		assert.ok(!JSON.stringify(invalid).includes(token));
		assert.equal(requests.length, 0);
	});
});

test("research tools use only scoped API, preserve metadata, duplicate flags, and minimize photos", async () => {
	await withMock(async ({ client, requests, handle }) => {
		let sourceWritten = false;
		handle((req, res) => {
			if (req.url.startsWith("/api/integrations/research/churches?") ) return res.end(JSON.stringify({ items: [record], nextCursor: "next" }));
			if (req.url.endsWith("/photos")) return res.end(JSON.stringify({ church: { ...record, version: 4, mediaKey: "media/churches/secret" }, photo: { id: "photo-1", reviewStatus: "pending", originalKey: "media/churches/secret/original.webp", thumbnailKey: "media/churches/secret/thumbnail.webp", source: token } }));
			if (req.method === "GET" && sourceWritten) return res.end(JSON.stringify({ ...record, version: 4 }));
			if (req.method === "PUT") sourceWritten = true;
			res.end(JSON.stringify({ ...record, duplicateFlags: [{ kind: "name", churchIds: ["candidate-1"] }] }));
		});
		const search = await call(client, "search_churches", { search: "kerk", limit: 3, cursor: "cursor" });
		assert.equal(search.structuredContent.data.nextCursor, "next");
		assert.equal(search.structuredContent.data.items[0].research.sources[0].url, source.url);
		const get = await call(client, "get_church", { id: record.id });
		assert.deepEqual(get.structuredContent.data.research, metadata);
		const created = await call(client, "create_church_draft", { name: record.name, place: record.place, country: record.country, coordinates: record.coordinates, clue: record.clue, historicalDescription: record.historicalDescription, idempotencyKey: key });
		assert.deepEqual(created.structuredContent.data.duplicateFlags, [{ kind: "name", churchIds: ["candidate-1"] }]);
		await call(client, "update_church_draft", { id: record.id, version: 3, idempotencyKey: key, fields: { name: "Updated" } });
		const newSource = { ...source, id: "source-2", url: "https://example.org/2" };
		const args = { id: record.id, version: 3, idempotencyKey: key, research: metadata, source: newSource };
		const tampered = await call(client, "add_church_source", { ...args, research: { ...metadata, sources: [] } });
		assert.equal(tampered.isError, true);
		assert.match(JSON.stringify(tampered), /snapshot differs/);
		assert.equal(requests.filter((request) => request.method === "PUT").length, 0);
		await call(client, "add_church_source", args);
		await call(client, "add_church_source", args);
		const writes = requests.filter((request) => request.method === "PUT");
		assert.equal(writes.length, 2);
		assert.equal(writes[0].body, writes[1].body);
		assert.deepEqual(JSON.parse(writes[0].body), { version: 3, idempotencyKey: key, research: { ...metadata, sources: [source, newSource] } });
		const photo = await call(client, "import_church_photo", photoArgs);
		assert.deepEqual(photo.structuredContent.data, { church: { id: record.id, version: 4 }, photo: { id: "photo-1", reviewStatus: "pending" } });
		assert.ok(!JSON.stringify(photo).includes("media/churches/"));
		for (const request of requests) {
			assert.ok(request.url.startsWith("/api/integrations/research/churches"));
			assert.equal(request.authorization, ["Bearer", token].join(" "));
			assert.ok(!request.url.includes(token));
		}
	});
});

test("reads retry transient errors; writes, redirects and unsafe configuration fail closed", async () => {
	await withMock(async ({ client, requests, handle }) => {
		let count = 0;
		handle((_req, res) => { count++; if (count === 1) res.writeHead(503).end("{}"); else res.end(JSON.stringify(record)); });
		assert.equal((await call(client, "get_church", { id: record.id })).isError, undefined);
		assert.equal(count, 2);
		count = 0;
		handle((_req, res) => { count++; res.writeHead(503).end("{}"); });
		const failedWrite = await call(client, "update_church_draft", { id: record.id, version: 3, idempotencyKey: key, fields: { name: "Updated" } });
		assert.equal(failedWrite.isError, true);
		assert.match(JSON.stringify(failedWrite), /reconcile first.*same idempotencyKey/);
		assert.equal(count, 1);
		count = 0;
		handle((_req, res) => { count++; res.writeHead(302, { location: "/api/admin" }).end(); });
		const redirected = await call(client, "get_church", { id: record.id });
		assert.match(JSON.stringify(redirected), /redirects are forbidden/);
		assert.equal(count, 1);
		assert.ok(!requests.some(({ url }) => url === "/api/admin"));
	});
	await withMock(async ({ client, requests }) => {
		assert.equal((await call(client, "get_church", { id: record.id })).isError, true);
		assert.equal(requests.length, 0);
	}, { KERKRADER_RESEARCH_MODE: "production" });
	await withMock(async ({ client, requests }) => {
		assert.equal((await call(client, "get_church", { id: record.id })).isError, true);
		assert.equal(requests.length, 0);
	}, { KERKRADER_RESEARCH_ORIGIN: "http://example.org" });
});

test("responses and bounded errors redact tokens and retain useful failure details", async () => {
	await withMock(async ({ client, handle }) => {
		handle((_req, res) => res.end(JSON.stringify({ ...record, name: `untrusted ${token}`, [token]: token })));
		const result = await call(client, "get_church", { id: record.id });
		assert.ok(!JSON.stringify(result).includes(token));
		assert.match(JSON.stringify(result), /REDACTED/);
		handle((req, res) => req.method === "GET" ? res.end(JSON.stringify(record)) : res.writeHead(409).end(JSON.stringify({ message: token, data: { duplicateFlags: [{ kind: "exact-wikidata", normalizedId: "Q123", churchIds: ["candidate-1"] }], [token]: token } })));
		const duplicate = await call(client, "add_church_source", { id: record.id, version: 3, idempotencyKey: key, research: metadata, source: { ...source, id: "source-2" } });
		assert.match(JSON.stringify(duplicate), /candidate-1/);
		assert.ok(!JSON.stringify(duplicate).includes(token));
		handle((_req, res) => res.writeHead(400).end(JSON.stringify({ message: token })));
		const license = await call(client, "import_church_photo", photoArgs);
		assert.match(JSON.stringify(license), /license evidence/);
		assert.ok(!JSON.stringify(license).includes(token));
		handle((_req, res) => res.writeHead(401).end("{}"));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /mcp:setup/);
		handle((_req, res) => res.writeHead(403).end("{}"));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /lacks the required scope/);
		handle((_req, res) => res.writeHead(404).end("{}"));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /Church or draft not found/);
		handle((_req, res) => res.writeHead(409).end("{}"));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /draft version changed/);
		handle((_req, res) => res.writeHead(422).end("{}"));
		assert.match(JSON.stringify(await call(client, "import_church_photo", photoArgs)), /Commons license could not be verified/);
		handle((_req, res) => res.writeHead(429, { "retry-after": "15" }).end(JSON.stringify({ message: token })));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /Retry after 15 seconds/);
		assert.ok(!JSON.stringify(await call(client, "get_church", { id: record.id })).includes(token));
		handle((_req, res) => res.end(JSON.stringify({ data: "x".repeat(300000) })));
		assert.match(JSON.stringify(await call(client, "get_church", { id: record.id })), /size limit/);
	});
});

test("environment credentials require explicit selection and a matching origin binding", async () => {
	for (const extra of [
		{ KERKRADER_RESEARCH_CREDENTIAL_SOURCE: undefined },
		{ KERKRADER_RESEARCH_TOKEN_ORIGIN: undefined },
		{ KERKRADER_RESEARCH_TOKEN_ORIGIN: "http://127.0.0.1:1" },
		{ KERKRADER_RESEARCH_ORIGIN: "http://127.0.0.1:3000/path" },
		{ KERKRADER_RESEARCH_ORIGIN: "http://127.0.0.1:3000?" },
		{ KERKRADER_RESEARCH_ORIGIN: "http://user@127.0.0.1:3000" },
		{ KERKRADER_RESEARCH_MODE: "production" },
	]) {
		await withMock(async ({ client, requests }) => {
			const result = await call(client, "get_church", { id: record.id });
			assert.equal(result.isError, true);
			assert.equal(requests.length, 0);
			assert.ok(!JSON.stringify(result).includes(token));
		}, extra);
	}
});

test("Windows protected setup and isolated plugin enforce credential binding and fail closed", { skip: process.platform !== "win32" }, async () => {
	const root = await mkdtemp(resolve(".mcp-credential-test-"));
	const installed = join(root, "installed plugin");
	const localData = join(root, "local app data");
	const helper = join(installed, "mcp-credentials.ps1");
	const store = join(localData, "Kerkrader", "mcp-credential.dat");
	const quote = (value) => `'${value.replaceAll("'", "''")}'`;
	const env = { ...process.env, LOCALAPPDATA: localData };
	const run = (action, args = []) => spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", helper, "-Action", action, ...args], { env, encoding: "utf8", timeout: 10000 });
	const setup = async (origin, success = true) => {
		const command = `function Read-Host { param($Prompt, [switch]$AsSecureString) ConvertTo-SecureString ([Console]::In.ReadLine()) -AsPlainText -Force }; & ${quote(helper)} -Action Setup -Mode local -Origin ${quote(origin)}`;
		const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], { env, timeout: 12000 });
		let output = "";
		child.stdout.on("data", chunk => { output += chunk; });
		child.stderr.on("data", chunk => { output += chunk; });
		child.stdin.end(`${token}\n`);
		const status = await new Promise((resolve, reject) => {
			child.on("error", reject);
			child.on("close", resolve);
		});
		assert.equal(status === 0, success, output);
		assert.ok(!output.includes(token));
		assert.ok(output.includes(`Target: local; origin: ${origin}.`), output);
	};
	try {
		await cp(resolve("plugins/kerkrader-local"), installed, { recursive: true });
		await mkdir(localData);
		assert.match(run("Status").stdout, /not configured/);
		const storedEnv = { LOCALAPPDATA: localData, KERKRADER_RESEARCH_CREDENTIAL_SOURCE: undefined, KERKRADER_RESEARCH_MODE: undefined, KERKRADER_RESEARCH_ORIGIN: undefined, KERKRADER_RESEARCH_TOKEN_ORIGIN: undefined, KERKRADER_RESEARCH_TOKEN: undefined };
		await withMock(async ({ client, requests, handle, origin }) => {
			handle((_req, res) => res.end(JSON.stringify(record)));
			assert.equal((await call(client, "get_church", { id: record.id })).isError, undefined);
			assert.equal(requests.at(-1).authorization, ["Bearer", token].join(" "));
			assert.ok(!(await readFile(store, "utf8")).includes(token));
			assert.match(run("Status").stdout, /Credential is configured in the local store/);
			assert.ok(run("Status").stdout.includes(`Target: local; origin: ${origin}.`));
			assert.match(run("Status").stdout, /API health was not checked/);
			assert.equal(JSON.parse(run("Read").stdout).origin, origin);
		}, storedEnv, {
			script: join(installed, "server.cjs"),
			backendHost: "::",
			originHost: "localhost",
			beforeConnect: async (origin) => {
				const port = new URL(origin).port;
				for (const host of ["127.0.0.1", "[::1]", "localhost"]) {
					const selected = `http://${host}:${port}`;
					await setup(selected);
					assert.equal(JSON.parse(run("Read").stdout).origin, selected);
				}
			},
		});
		const original = await readFile(store);
		await setup("http://127.0.0.1:1", false);
		assert.deepEqual(await readFile(store), original);
		await withMock(async ({ client, requests }) => {
			assert.equal((await call(client, "get_church", { id: record.id })).isError, true);
			assert.equal(requests.length, 0);
		}, { LOCALAPPDATA: localData });
		await writeFile(store, "corrupted");
		assert.notEqual(run("Status").status, 0);
		await withMock(async ({ client, requests }) => {
			assert.equal((await call(client, "get_church", { id: record.id })).isError, true);
			assert.equal(requests.length, 0);
		}, storedEnv, { script: join(installed, "server.cjs") });
		assert.equal(run("Remove").status, 0);
		assert.match(run("Status").stdout, /not configured/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("a stalled write response times out without an automatic retry", { timeout: 15000 }, async () => {
	await withMock(async ({ client, requests, handle }) => {
		handle((_req, res) => {
			res.writeHead(200);
			res.write('{"id":');
		});
		const started = Date.now();
		const result = await call(client, "update_church_draft", {
			id: record.id, version: 3, idempotencyKey: key, fields: { name: "Updated" },
		});
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result), /outcome is unknown/);
		assert.equal(requests.length, 1);
		assert.ok(Date.now() - started < 12000);
	});
});
