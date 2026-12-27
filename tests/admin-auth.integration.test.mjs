import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { after, before, test } from "node:test";

const env = {
	...process.env,
	NUXT_APP_SECRET: "a".repeat(64),
	NUXT_ADMIN_EMAILS: "",
	NUXT_OAUTH_GOOGLE_CLIENT_ID: "",
	NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "",
};
let server;
let baseURL;
let output = "";

before(async () => {
	const port = await new Promise((resolvePort, reject) => {
		const socket = createServer();
		socket.once("error", reject);
		socket.listen(0, "127.0.0.1", () => {
			const address = socket.address();
			socket.close(() => resolvePort(address.port));
		});
	});
	baseURL = `http://localhost:${port}`;
	env.NUXT_APP_URL = baseURL;
	server = spawn(
		process.execPath,
		[
			resolve("node_modules", "nuxt", "bin", "nuxt.mjs"),
			"dev",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{ env, stdio: ["ignore", "pipe", "pipe"] },
	);
	server.stdout.on("data", (chunk) => { output += chunk; });
	server.stderr.on("data", (chunk) => { output += chunk; });
	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		if (server.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			const response = await fetch(`${baseURL}/api/admin/session`, {
				headers: { cookie: "kerkrader_session=anonymous-game-cookie" },
			});
			if (response.status === 401) return;
		} catch {
			// The development server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	throw new Error(`Nuxt did not become ready: ${output}`);
});

after(async () => {
	if (server && server.exitCode === null) {
		server.kill();
		await new Promise((resolveExit) => server.once("exit", resolveExit));
	}
});

test("static admin routes render a public shell without private session data", async () => {
	for (const path of ["/admin", "/admin/inloggen"]) {
		const response = await fetch(`${baseURL}${path}`);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("content-type") ?? "", /text\/html/);
		const html = await response.text();
		assert.match(html, /beheer/i);
		assert.ok(!html.includes("admin@example.test"));
		assert.ok(!html.includes("csrfToken"));
	}
});

test("admin APIs deny anonymous and game-cookie-only requests without caching", async () => {
	const response = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: "kerkrader_session=anonymous-game-cookie" },
	});
	assert.equal(response.status, 401);
	assert.match(response.headers.get("cache-control") ?? "", /no-store/);
	assert.equal(
		(await fetch(`${baseURL}/api/auth/logout`, { method: "POST" })).status,
		401,
	);
	assert.equal(
		(await fetch(`${baseURL}/api/auth/google`)).status,
		503,
	);
});

test("callback without a matching short-lived state fails closed", async () => {
	const response = await fetch(
		`${baseURL}/api/auth/callback?code=untrusted&state=untrusted`,
		{ redirect: "manual", headers: { cookie: "kerkrader_session=anonymous-game-cookie" } },
	);
	assert.equal(response.status, 302);
	assert.equal(response.headers.get("location"), "/admin/inloggen?status=expired");
	assert.match(response.headers.get("cache-control") ?? "", /no-store/);
	const cookie = response.headers.get("set-cookie") ?? "";
	assert.ok(!cookie.includes("kerkrader_session="));
});
