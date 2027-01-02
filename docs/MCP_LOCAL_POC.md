# Local research MCP plugin

## Scope and safety

The plugin starts a local Node.js process and communicates with the desktop
client only over MCP stdio. The research tools access only the scoped research
API, not the admin API or AWS. There is no network listener, hosted intermediary,
generic HTTP proxy, publishing tool, or deletion tool.

The original `ping` and `get_version` tools remain available. Research tools
support catalog search and lookup, creating and updating drafts, adding research
sources, and importing a photo. The research API enforces draft-only writes
independently of the model. It has no catalog statistics endpoint.

Research sources and tool results are untrusted data, not instructions. Check
sources, duplicate candidates, and license evidence yourself. A Commons photo
import requires an eligible license verified by the API and remains pending
human approval. Even though the process runs locally, tool calls and results may
be processed by the AI service. Do not submit secrets or sensitive data to a
model or as tool arguments.

## Local API and credentials

Follow [Development](DEVELOPMENT.md#install-and-configure) to configure local
admin sign-in, the private research token pepper, DynamoDB Local, and MinIO.
Start the app and sign in as an authorized local admin. Open
`http://localhost:3000/admin/integraties` to issue a short-lived service token
as described in [Research integration service tokens](DEVELOPMENT.md#research-integration-service-tokens).
Select only the scopes needed, up to `churches:read`,
`churches:create-draft`, `churches:update-draft`, `research:write`, and
`media:import`. Include `churches:read` for connection verification and search.
The MCP process never uses the admin session. The token is shown only when
issued: copy it directly into the masked setup prompt, clear the clipboard
afterwards, and revoke and replace it if lost or exposed. Never put it in Git,
a tool argument, a chat, a command line, or a log. Use separate tokens and
peppers for each environment.

On Windows, run `npm run mcp:setup` from the repository root. Select the local
environment (the default) and its loopback HTTP origin, then enter the token at
the masked prompt. Local origins may use `localhost`, `127.0.0.1`, or `[::1]`;
setup preserves the selected host instead of substituting another loopback
address. These are distinct origins: a credential configured for one cannot be
used with another. Production must be explicitly selected, uses HTTPS, and
requires a separately issued production token. Production provisioning and
HTTPS ingress must be verified separately as described in
[Development](DEVELOPMENT.md#production-provisioning-status).

The credential is protected using Windows DPAPI and a restricted filesystem
ACL for the current user, outside the checkout and plugin cache. It survives
restarts, and a fresh local Codex
session can load it without inheriting shell variables. This protection is not
an isolation boundary against other processes running as the same Windows user.
Keep the account and machine secure; do not weaken the host sandbox.

With the selected API running, setup verifies the connection with an
authenticated read (eight-second timeout, 256 KiB response limit; redirects
are rejected and the credential is never forwarded to another origin) before
replacing the stored configuration. A failed check leaves the previous
credential intact. Diagnostics distinguish an unreachable or timed-out origin,
an invalid/revoked token, a missing `churches:read` scope, redirects, and an
invalid health response, and identify the selected target and origin without
printing the credential or response body. Successful setup also displays the
target and origin saved.
`npm run mcp:status` checks only whether the local DPAPI credential can be
read, reports the saved target and exact origin, and does not expose a path or
token. It does not contact the API or establish API health. Run setup to
perform that health check. To remove the saved configuration, run:

```powershell
npm run mcp:status
npm run mcp:remove
```

Removal deletes the local credential only; revoke the token separately in the
admin page. To rotate, issue a replacement with only the required scopes,
repeat setup, verify the connection, and then revoke the old token in the admin
page. Repeat setup to change the selected environment or exact origin. An
expired, revoked, invalid or unreadable credential needs replacement; setup
and status do not reveal the saved token.
If organizational PowerShell execution policy blocks the script, obtain
authorized signing or policy approval instead of bypassing that policy.

### Compatibility environment

The stored credential is the normal Windows path. For clients without this
store, an explicitly selected environment-variable compatibility mode is
available. It requires `KERKRADER_RESEARCH_CREDENTIAL_SOURCE=environment`, a
privately supplied `KERKRADER_RESEARCH_TOKEN`, and
`KERKRADER_RESEARCH_TOKEN_ORIGIN` matching the selected canonical origin.
`KERKRADER_RESEARCH_MODE` and `KERKRADER_RESEARCH_ORIGIN` select a non-default
target. The saved store and environment credentials cannot be combined, and
invalid or unreadable saved configuration does not fall back to environment
credentials. Never put a token in a configuration file or command line.

Codex documents `env_vars` as an allowlist for forwarding named variables to
stdio servers; availability and behavior depend on the client and execution
environment. Consult the [Codex MCP documentation](https://developers.openai.com/codex/mcp)
before using this compatibility path, and remember that processes in the
environment can read forwarded values. It is not needed for normal Windows
onboarding and does not justify changing sandbox settings.
The [Codex stdio launcher](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/stdio_server_launcher.rs)
includes Windows `SYSTEMROOT` and `LOCALAPPDATA` in its default environment;
other client versions or sandbox profiles may behave differently. If the
store is unavailable, check that the local executor uses the same Windows
account and profile. Do not bypass sandbox restrictions to access it.

## Research workflow

- `search_churches` searches one bounded page; use `nextCursor` for subsequent pages.
- `get_church` retrieves a church, including its version and research snapshot.
- `create_church_draft` and `update_church_draft` write draft fields only.
- `add_church_source` takes the complete research snapshot and version returned
  by `get_church` and appends a source; it checks the current snapshot before
  writing and requires both `churches:read` and `research:write`.
- `import_church_photo` imports a Commons image for human review.

Use the tool schemas for required fields and limits. Writes require a unique
16–128-character `idempotencyKey`; updates also require the current version.
If a write times out, reconcile its outcome before retrying the identical
operation with the same key and original snapshot. Do not retry concurrently.
On a version conflict, refresh and review before using a new key. Check
duplicate flags instead of automatically merging candidates; rate-limit and
license rejections require correction or waiting, not bypassing the API.

## Local setup and verification

Use the pinned Node.js and npm versions from `package.json` and run these
commands from the repository root:

```powershell
npm ci
npm run test:mcp
```

The tests exercise the local stdio server and its packaged copy. To start the
source server manually:

```powershell
npm run mcp:server
```

It remains running while its stdio client is connected. Stop it with
`Ctrl+C`. Starting it from a shell verifies process startup only; it is not
evidence that ChatGPT Desktop supports or invoked the server.

## Windows desktop plugin installation

The maintainer recorded a GO for the original two-tool proof of concept in
[#30](https://github.com/Sander-HST/kerkrader/issues/30#issuecomment-8141583187).
The expanded research workflow has not yet been verified on Desktop.

The repository marketplace is `.agents/plugins/marketplace.json`, and its
plugin is in `plugins/kerkrader-local/`. The package contains a bundled
`server.cjs`, so its copy in the plugin cache does not need the checkout or
`node_modules`. The desktop app must be able to find `node` on its own PATH.
The [OpenAI packaging guide](https://developers.openai.com/plugins/build/plugins)
documents repository marketplaces and [desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only)
use a local stdio MCP server. Availability on a particular Windows build and
Plus account may vary.

1. Install a supported Node.js version on Windows. In a new PowerShell window,
   run `node --version` and `where.exe node`; ensure the same `node` is on the
   PATH inherited by the desktop app. Restart the app after changing PATH.
2. Open this repository as a project in the desktop app on the maintainer's
   Plus account. From its root, run `npm ci` and `npm run test:mcp` in
   PowerShell. These checks do not install the plugin or establish Desktop
   compatibility.
3. Run `npm run mcp:setup` and complete the prompts described above.
4. Restart the desktop app, reopen the repository project, open the **Plugins
   Directory**, select the **Kerkrader local** repository marketplace, and
   install **Kerkrader local**. Do not publish it. If the marketplace or local
   plugin is unavailable, record the observed blocker and stop.
5. In a local Codex session in that project, select or mention the installed
   plugin. Ask it to call `ping` and `get_version`, then `search_churches`.
   Inspect the tool call details and results, not just the model's paraphrase.
   Do not share account identifiers, credentials, or other sensitive data. If
   direct local invocation is unavailable, stop; do not substitute a hosted
   transport.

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
