import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { build } from "esbuild";

test("stdio server exposes and answers only ping and get_version", async () => {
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
			["get_version", "ping"],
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

	const cache = await mkdtemp(join(tmpdir(), "kerkrader plugin cache "));
	const installedRoot = join(cache, "installed plugin");
	const client = new Client({ name: "kerkrader-plugin-test", version: "1.0.0" });
	try {
		await cp(pluginRoot, installedRoot, { recursive: true });
		const transport = new StdioClientTransport({
			command: server.command,
			args: server.args.map(argument => argument.replaceAll("${PLUGIN_ROOT}", installedRoot)),
			cwd: server.cwd.replaceAll("${PLUGIN_ROOT}", installedRoot),
			stderr: "pipe",
		});
		await client.connect(transport);
		const { tools } = await client.listTools();
		assert.deepEqual(tools.map(({ name }) => name).sort(), ["get_version", "ping"]);
		assert.deepEqual((await client.callTool({ name: "ping" })).structuredContent, { status: "ok" });
		assert.deepEqual((await client.callTool({ name: "get_version" })).structuredContent, { version: "0.1.0" });
	} finally {
		await client.close();
		await rm(cache, { recursive: true, force: true });
	}
});
