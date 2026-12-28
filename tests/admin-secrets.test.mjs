import assert from "node:assert/strict";
import test from "node:test";
import { createAdminSecretsLoader } from "../server/utils/admin-secrets.ts";
import { checkDatabaseReadiness } from "../server/utils/database-readiness.ts";

const payload = {
	NUXT_APP_SECRET: "x".repeat(32),
	NUXT_OAUTH_GOOGLE_CLIENT_ID: "client-id",
	NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "client-secret",
	NUXT_ADMIN_EMAILS: "admin@example.test",
};

test("secret cache deduplicates requests, expires after five minutes and picks up rotation", async () => {
	let time = 0;
	let calls = 0;
	let current = payload;
	const load = createAdminSecretsLoader(async () => {
		calls++;
		return JSON.stringify(current);
	}, () => time);
	const [first, concurrent] = await Promise.all([load("id"), load("id")]);
	assert.deepEqual(first, concurrent);
	assert.equal(calls, 1);
	current = { ...payload, NUXT_ADMIN_EMAILS: "", NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "rotated" };
	time = 299_999;
	assert.equal((await load("id")).adminEmails, payload.NUXT_ADMIN_EMAILS);
	time = 300_000;
	const rotated = await load("id");
	assert.equal(rotated.adminEmails, "");
	assert.equal(rotated.oauth.google.clientSecret, "rotated");
	assert.equal(calls, 2);
	await load("other-id");
	assert.equal(calls, 3);
});

test("secret fetch and malformed payload failures are sanitized, fail closed and retry", async () => {
	let time = 0;
	let result = JSON.stringify(payload);
	let calls = 0;
	const load = createAdminSecretsLoader(async () => {
		calls++;
		if (result instanceof Error) throw result;
		return result;
	}, () => time);
	await load("id");
	time = 300_000;
	for (const bad of [
		new Error("sensitive-secret-should-not-leak"),
		undefined,
		"not-json-sensitive-secret",
		"[]",
		JSON.stringify({ ...payload, NUXT_APP_SECRET: "short" }),
		JSON.stringify({ ...payload, NUXT_OAUTH_GOOGLE_CLIENT_ID: "" }),
		JSON.stringify({ ...payload, NUXT_OAUTH_GOOGLE_CLIENT_SECRET: " " }),
		JSON.stringify({ ...payload, NUXT_ADMIN_EMAILS: null }),
	]) {
		result = bad;
		await assert.rejects(load("id"), (error) => {
			assert.equal(error.statusCode, 503);
			assert.ok(!String(error).includes("sensitive-secret"));
			return true;
		});
	}
	result = JSON.stringify(payload);
	assert.equal((await load("id")).appSecret, payload.NUXT_APP_SECRET);
	assert.equal(calls, 10);
	await assert.rejects(load(" "), { statusCode: 503 });
});

test("database readiness requires both configured tables to be active", async () => {
	const seen = [];
	const describe = async (command) => {
		seen.push(command.input.TableName);
		return { Table: { TableStatus: "ACTIVE" } };
	};
	await checkDatabaseReadiness(describe, ["churches", "challenges"]);
	assert.deepEqual(seen, ["churches", "challenges"]);
	await assert.rejects(checkDatabaseReadiness(async (command) => {
		if (command.input.TableName === "challenges") throw new Error("not found");
		return { Table: { TableStatus: "ACTIVE" } };
	}, ["churches", "challenges"]));
	await assert.rejects(checkDatabaseReadiness(async () => ({
		Table: { TableStatus: "CREATING" },
	}), ["churches", "challenges"]));
});
