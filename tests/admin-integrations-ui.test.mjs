import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("admin integration page follows token API and secret handling contracts", async () => {
	const page = await readFile("app/pages/admin/integraties.vue", "utf8");

	assert.match(page, /\/api\/admin\/integrations\/research\/tokens/);
	assert.match(page, /x-csrf-token/);
	assert.match(page, /expiresInDays/);
	assert.match(page, /churches:read/);
	assert.match(page, /churches:create-draft/);
	assert.match(page, /churches:update-draft/);
	assert.match(page, /research:write/);
	assert.match(page, /media:import/);
	assert.match(page, /Bewaar dit token nu/);
	assert.match(page, /navigator\.clipboard/);
	assert.match(page, /method: "DELETE"/);
	assert.match(page, /nextCursor/);
	assert.match(page, /npm run mcp:setup/);
	assert.match(page, /createdAt: string \| null/);
	assert.match(page, /expiresAt: string \| null/);
	assert.match(page, /revokedAt: string \| null/);
	assert.match(page, /Onbekend/);
	assert.match(page, /wachtwoordkluis/);
	assert.match(page, /niet via issues, chat, shellgeschiedenis of logboeken/);
	assert.doesNotMatch(page, /statusMessage/);
	assert.doesNotMatch(page, /[?&]token=/);

	const layout = await readFile("app/layouts/admin.vue", "utf8");
	const dashboard = await readFile("app/pages/admin/index.vue", "utf8");
	assert.match(layout, /to="\/admin\/integraties"/);
	assert.match(dashboard, /to="\/admin\/integraties"/);
});
