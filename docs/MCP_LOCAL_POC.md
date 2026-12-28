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
Start the app and sign in as an authorized local admin. Issue a separate
short-lived service token as described in
[Research integration service tokens](DEVELOPMENT.md#research-integration-service-tokens);
grant only the scopes needed, up to `churches:read`,
`churches:create-draft`, `churches:update-draft`, `research:write`, and
`media:import`. The MCP process never uses the admin session. Save the
one-time token in a local secret manager, not in Git, a tool argument, a chat,
or a log. Issue a separate token and pepper for each environment; rotate or
revoke it if exposed.

For example, after signing in on `http://localhost:3000`, an admin can run the
following in that page's developer console to issue a local token and copy it
to the clipboard. The browser may ask for clipboard permission. Paste it
directly into the local secret manager, then clear the clipboard; do not share
developer tools or network captures containing the response. If copying fails
after issuance, revoke the token and issue a replacement.

```js
await (async () => {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
  const sessionResponse = await fetch('/api/admin/session');
  if (!sessionResponse.ok) throw new Error('Admin session unavailable');
  const { csrfToken } = await sessionResponse.json();
  const response = await fetch('/api/admin/integrations/research/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({
      name: 'Local research MCP',
      scopes: ['churches:read', 'churches:create-draft', 'churches:update-draft', 'research:write', 'media:import'],
      expiresInDays: 30,
    }),
  });
  if (!response.ok) throw new Error('Token issuance failed');
  const { token } = await response.json();
  await navigator.clipboard.writeText(token);
})();
```

On Windows, start the desktop application from a process that inherits these
environment variables. For example, in a private PowerShell session, retrieve
the token from your secret manager and enter it at the masked prompt:

```powershell
$env:KERKRADER_RESEARCH_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host 'Research token' -AsSecureString)).Password
```

By default the API origin is `http://127.0.0.1:3000`. To use another local
loopback port, set `KERKRADER_RESEARCH_ORIGIN` to that HTTP origin. For an
explicitly selected production target, set `KERKRADER_RESEARCH_MODE` to
`production` and `KERKRADER_RESEARCH_ORIGIN` to its HTTPS origin, for example:

```powershell
$env:KERKRADER_RESEARCH_MODE = 'production'
$env:KERKRADER_RESEARCH_ORIGIN = 'https://kerkrader.nl'
```

Use the separately issued production token, not the local one. Do not put a
token into plugin configuration, a command line, or a checked-in file.
Close existing Desktop processes before launching from the configured
environment; verify the plugin inherits the variables. If the launcher does not
inherit them, consult its documentation for a private environment mechanism
instead of embedding credentials in the plugin. Remove the process variable
and close the shell when finished. Production provisioning and HTTPS ingress
must be verified separately as described in [Development](DEVELOPMENT.md#production-provisioning-status).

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
2. Open this repository as a project in ChatGPT Desktop on the maintainer's
   Plus account. From its root, run `npm ci` and `npm run test:mcp` in
   PowerShell. These checks do not install the plugin or establish Desktop
   compatibility.
3. Restart ChatGPT Desktop, reopen the repository project, open the **Plugins
   Directory**, select the **Kerkrader local** repository marketplace, and
   install **Kerkrader local**. Do not publish it. If the marketplace or local
   plugin is unavailable, record the observed blocker and stop.
4. In a thread running locally in that project, select or mention the installed
   plugin. Ask it to call `ping` and `get_version`, then discover and call a
   research tool. Inspect the tool call details and results, not just the model's
   paraphrase. Do not share account identifiers, credentials, or other sensitive
   data. If direct local invocation is unavailable, stop; do not substitute a
   hosted transport.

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
