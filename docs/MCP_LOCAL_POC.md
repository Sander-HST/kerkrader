# Local MCP proof of concept

## Scope and safety

This proof of concept starts a local Node.js process and communicates only over
stdin/stdout using MCP stdio. It exposes exactly two tools:

- `ping` returns `{ "status": "ok" }`.
- `get_version` returns `{ "version": "0.1.0" }`.

The server does not open a network port, access the Kerkrader API or AWS, read
credentials, or write logs containing tool data. Tool calls contain no
arguments, and results contain no application or player data. Do not add secrets
or sensitive data to tool configuration or test output. As with other ChatGPT
tool calls, do not send sensitive information through a model.

## Local setup and verification

Use the repository's supported Node.js version (Node 22.22.3+, 24.15.0+, or
26+) and run these commands from the repository root:

```powershell
npm ci
npm run test:mcp
```

The test starts the MCP server as a child process over stdio, discovers the
advertised tools, calls both tools, and checks their structured results. To
start the server manually:

```powershell
npm run mcp:server
```

It remains running while its stdio client is connected. Stop it with
`Ctrl+C`. Starting it from a shell verifies process startup only; it is not
evidence that ChatGPT Desktop supports or invoked the server.

## ChatGPT Desktop compatibility and maintainer verification

**Status: not verified on the maintainer's Windows machine or ChatGPT Plus
account. No GO/NO-GO decision has been recorded.**

As checked on 2026-12-27, OpenAI's [custom MCP server instructions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
describe connecting to a public HTTPS MCP endpoint or using Secure MCP Tunnel
for a private/local server. They do not document a direct stdio configuration
for ChatGPT Desktop. Secure MCP Tunnel is a hosted intermediary and is outside
this issue's authorization; this proof of concept does not configure or use it.
Therefore a supported ChatGPT Desktop version for direct local stdio and
account availability have not been established. Do not claim desktop discovery
or tool invocation based on the local test.

Before deciding this milestone, the maintainer must test on the target Windows
machine and actual Plus account using a ChatGPT-supported direct local stdio
connection, if one is available without a hosted intermediary. Record the
following evidence in this issue:

| Evidence | Maintainer result |
| --- | --- |
| Windows version | Not recorded |
| ChatGPT Desktop version/build | Not recorded |
| Account plan and relevant MCP setting availability | Not recorded |
| Connection method (must be direct/local; no tunnel) | Not recorded |
| `ping` discovered and returned `{ "status": "ok" }` | Not recorded |
| `get_version` discovered and returned `{ "version": "0.1.0" }` | Not recorded |
| Decision: GO or NO-GO, recorded explicitly by maintainer | Not recorded |

If direct local stdio is unavailable on the target account, record **NO-GO**
and the observed blocker on the issue. Do not substitute a tunnel, hosted
endpoint, public plugin, production credential, or AWS access without separate
approval. If both tools are actually invoked successfully, record the exact
desktop build and evidence before recording **GO**. AI1.02–AI1.06 must not begin
implementation until the maintainer explicitly records GO on the issue.
