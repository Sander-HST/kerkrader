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

The tests start both the source server and a copy of the packaged server from
an isolated cache-like directory, discover and call both tools, and check their
structured results. They also check that the package matches a fresh bundle and
has no external non-Node dependencies. To start the source server manually:

```powershell
npm run mcp:server
```

It remains running while its stdio client is connected. Stop it with
`Ctrl+C`. Starting it from a shell verifies process startup only; it is not
evidence that ChatGPT Desktop supports or invoked the server.

## Windows desktop plugin installation

**Status: not verified on the maintainer's Windows machine or ChatGPT Plus
account. No GO/NO-GO decision has been recorded.**

The repository marketplace is `.agents/plugins/marketplace.json`, and its
plugin is in `plugins/kerkrader-local/`. The package contains a bundled
`server.cjs`, so its copy in the plugin cache does not need the checkout or
`node_modules`. The desktop app must be able to find `node` on its own PATH.
The [OpenAI packaging guide](https://developers.openai.com/plugins/build/plugins)
documents repository marketplaces and [desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only)
use a local stdio MCP server. Availability on a particular Windows build and
Plus account is still unverified.

1. Install a supported Node.js version on Windows. In a new PowerShell window,
   run `node --version` and `where.exe node`; ensure the same `node` is on the
   PATH inherited by the desktop app. Restart the app after changing PATH.
2. Open this repository as a project in ChatGPT Desktop on the maintainer's
   Plus account. From its root, run `npm ci` and `npm run test:mcp` in
   PowerShell. These checks do not install the plugin or establish Desktop
   compatibility.
3. Restart ChatGPT Desktop, reopen the repository project, open the **Plugins
   Directory**, select the **Kerkrader local** repository marketplace, and
   install **Kerkrader local**. Do not publish it. If the marketplace or local
   plugin is unavailable, record the observed blocker and stop.
4. In a thread running locally in that project, select or mention the installed
   plugin. Ask it to call `ping` and then `get_version`. Inspect the tool call
   details and results, not just the model's paraphrase. The expected structured
   results are `{ "status": "ok" }` and `{ "version": "0.1.0" }`, respectively
   (their text content is `pong` and `0.1.0`). Record evidence of both calls
   without sharing account identifiers, credentials, or other sensitive data.
5. Record the desktop build, account availability, results and an explicit
   **GO** or **NO-GO** on the issue. If direct local invocation is unavailable,
   record **NO-GO** and the blocker; do not substitute another transport.

OpenAI documents local plugin copies under
`~/.codex/plugins/cache/<marketplace>/<plugin>/local/` (on Windows, under the
user profile). The launcher uses `${PLUGIN_ROOT}` to refer to that installed
copy, including when the path contains spaces; it does not point back into the
checkout. If the desktop app cannot find Node, check the app's inherited PATH
and restart it. If the marketplace or a changed plugin is not visible, restart
the app with the repository open; if necessary, reinstall the local plugin and
repeat verification. Cache behavior and Windows execution have not been
independently verified here.

After changing `tools/mcp-server.ts`, run `npm run mcp:build` to update the
checked-in standalone bundle and `npm run test:mcp` to verify it. If bundled
dependencies change, update the corresponding license notices in the plugin.
The bundle is generated from the existing server; do not edit it manually.
There is no network listener, hosted intermediary, Secure MCP Tunnel, public
endpoint, production credential, or backend integration in this package.

## Evidence and decision

The maintainer must record the following evidence in the issue:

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
