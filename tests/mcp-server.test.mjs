import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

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
