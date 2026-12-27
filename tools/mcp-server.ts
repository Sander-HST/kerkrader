import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const serverVersion = "0.1.0";
const server = new McpServer({
	name: "kerkrader-local-tools",
	version: serverVersion,
});

server.registerTool(
	"ping",
	{
		description: "Check that the local Kerkrader MCP server is responding.",
		inputSchema: {},
		outputSchema: { status: z.literal("ok") },
	},
	async () => ({
		content: [{ type: "text", text: "pong" }],
		structuredContent: { status: "ok" },
	}),
);

server.registerTool(
	"get_version",
	{
		description: "Return the version of the local Kerkrader MCP server.",
		inputSchema: {},
		outputSchema: { version: z.string() },
	},
	async () => ({
		content: [{ type: "text", text: serverVersion }],
		structuredContent: { version: serverVersion },
	}),
);

try {
	await server.connect(new StdioServerTransport());
} catch {
	console.error("The local Kerkrader MCP server could not start.");
	process.exitCode = 1;
}
