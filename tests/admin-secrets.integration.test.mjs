import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { createApp, toNodeListener } from "h3";
import { beginGoogleSignIn, getAdminSession, requireAdmin } from "../server/utils/admin-auth.ts";

test("admin requests use rotated secrets while public requests do not access Secrets Manager", async () => {
	const oldEnv = { ...process.env };
	const originalSend = SecretsManagerClient.prototype.send;
	const originalFetch = globalThis.fetch;
	const originalNow = Date.now;
	const originalConfig = globalThis.useRuntimeConfig;
	let time = originalNow();
	let secretCalls = 0;
	let discoveries = 0;
	let fail = false;
	let payload = {
		NUXT_APP_SECRET: "x".repeat(32),
		NUXT_OAUTH_GOOGLE_CLIENT_ID: "first-client",
		NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "first-secret",
		NUXT_ADMIN_EMAILS: "admin@example.test",
	};
	process.env.NUXT_ADMIN_SECRET_ID = "test-id";
	process.env.NUXT_APP_SECRET = "local-secret-that-must-not-be-used";
	globalThis.useRuntimeConfig = () => ({ appURL: "https://example.test" });
	Date.now = () => time;
	SecretsManagerClient.prototype.send = async (command) => {
		secretCalls++;
		assert.equal(command.input.SecretId, "test-id");
		if (fail) throw new Error("sensitive-secret-should-not-leak");
		return { SecretString: JSON.stringify(payload) };
	};
	globalThis.fetch = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === "https://accounts.google.com/.well-known/openid-configuration") {
			discoveries++;
			return Response.json({
				issuer: "https://accounts.google.com",
				authorization_endpoint: "https://accounts.google.com/authorize",
				token_endpoint: "https://oauth2.googleapis.com/token",
				jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
			});
		}
		return originalFetch(input, init);
	};
	const app = createApp();
	app.use("/public", () => ({ ok: true }));
	app.use("/login", async (event) => ({ url: (await beginGoogleSignIn(event)).href }));
	app.use("/issue", async (event) => {
		const session = await getAdminSession(event);
		await session.update({
			identity: { sub: "subject", email: "admin@example.test", name: "Admin" },
			csrfToken: "csrf",
			expiresAt: time + 3_600_000,
		});
		return { ok: true };
	});
	app.use("/protected", async (event) => requireAdmin(event));
	const server = createServer(toNodeListener(app));
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const base = `http://127.0.0.1:${server.address().port}`;
	try {
		assert.equal((await fetch(`${base}/public`)).status, 200);
		assert.equal(secretCalls, 0);
		let login = await (await fetch(`${base}/login`)).json();
		assert.equal(new URL(login.url).searchParams.get("client_id"), "first-client");
		assert.equal(discoveries, 1);
		const issued = await fetch(`${base}/issue`);
		const cookie = issued.headers.get("set-cookie").split(";")[0];
		assert.equal((await fetch(`${base}/protected`, { headers: { cookie } })).status, 200);
		assert.equal(secretCalls, 1);

		payload = { ...payload, NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "second-secret" };
		time += 300_000;
		login = await (await fetch(`${base}/login`)).json();
		assert.equal(new URL(login.url).searchParams.get("client_id"), "first-client");
		assert.equal(discoveries, 2);
		payload = { ...payload, NUXT_OAUTH_GOOGLE_CLIENT_ID: "second-client", NUXT_ADMIN_EMAILS: "" };
		time += 300_000;
		login = await (await fetch(`${base}/login`)).json();
		assert.equal(new URL(login.url).searchParams.get("client_id"), "second-client");
		assert.equal(discoveries, 3);
		assert.equal((await fetch(`${base}/protected`, { headers: { cookie } })).status, 403);

		payload = { ...payload, NUXT_APP_SECRET: "y".repeat(32), NUXT_ADMIN_EMAILS: "admin@example.test" };
		time += 300_000;
		assert.equal((await fetch(`${base}/protected`, { headers: { cookie } })).status, 401);

		time += 300_000;
		fail = true;
		const response = await fetch(`${base}/protected`, { headers: { cookie } });
		assert.equal(response.status, 503);
		assert.ok(!(await response.text()).includes("sensitive-secret"));
		const callsAfterFailure = secretCalls;
		assert.equal((await fetch(`${base}/public`)).status, 200);
		assert.equal(secretCalls, callsAfterFailure);

		delete process.env.NUXT_ADMIN_SECRET_ID;
		process.env.NUXT_APP_SECRET = "local-secret-that-is-long-enough-123";
		globalThis.useRuntimeConfig = () => ({
			appURL: "https://example.test",
			appSecret: process.env.NUXT_APP_SECRET,
			adminEmails: "admin@example.test",
			oauth: { google: { clientId: "local", clientSecret: "local" } },
		});
		const localCookie = (await fetch(`${base}/issue`)).headers.get("set-cookie").split(";")[0];
		assert.equal((await fetch(`${base}/protected`, { headers: { cookie: localCookie } })).status, 200);
		assert.equal(secretCalls, callsAfterFailure);
		process.env.NUXT_APP_SECRET = "mismatched-secret-that-is-long-enough";
		globalThis.useRuntimeConfig = () => ({ appSecret: "different-secret-that-is-long-enough" });
		assert.equal((await fetch(`${base}/protected`, { headers: { cookie: localCookie } })).status, 503);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		SecretsManagerClient.prototype.send = originalSend;
		globalThis.fetch = originalFetch;
		globalThis.useRuntimeConfig = originalConfig;
		Date.now = originalNow;
		process.env = oldEnv;
	}
});
