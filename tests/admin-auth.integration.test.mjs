import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { startMockOidcProvider } from "./helpers/mock-oidc-provider.mjs";

const env = {
	...process.env,
	NUXT_APP_SECRET: "a".repeat(64),
	NUXT_ADMIN_EMAILS: "admin@example.test",
	NUXT_OAUTH_GOOGLE_CLIENT_ID: "admin-test-client",
	NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "test-client-secret",
};
let server;
let baseURL;
let output = "";
let provider;

async function freePort() {
	return new Promise((resolvePort, reject) => {
		const socket = createServer();
		socket.once("error", reject);
		socket.listen(0, "127.0.0.1", () => {
			const address = socket.address();
			socket.close(() => resolvePort(address.port));
		});
	});
}

function startNuxt(port, serverEnv = env) {
	const child = spawn(
		process.execPath,
		[
			"--import",
			resolve("tests/helpers/mock-google-fetch.mjs"),
			resolve("node_modules", "nuxt", "bin", "nuxt.mjs"),
			"dev",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{ env: serverEnv, stdio: ["ignore", "pipe", "pipe", "ipc"] },
	);
	child.stdout.on("data", (chunk) => { output += chunk; });
	child.stderr.on("data", (chunk) => { output += chunk; });
	return child;
}

async function stopNuxt(child) {
	if (child && child.exitCode === null) {
		child.kill();
		await new Promise((resolveExit) => child.once("exit", resolveExit));
	}
}

before(async () => {
	provider = await startMockOidcProvider({ google: true });
	const port = await freePort();
	baseURL = `http://localhost:${port}`;
	env.NUXT_APP_URL = baseURL;
	env.MOCK_GOOGLE_ORIGIN = provider.issuer;
	server = startNuxt(port);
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
	await stopNuxt(server);
	await provider?.close();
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
	const tampered = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: "kerkrader_admin=tampered" },
	});
	assert.equal(tampered.status, 401);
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

test("Google OIDC login, allowlist revocation, CSRF and logout use the admin session only", async () => {
	const login = await fetch(`${baseURL}/api/auth/google`, { redirect: "manual" });
	assert.equal(login.status, 302);
	assert.match(login.headers.get("cache-control") ?? "", /no-store/);
	const authorization = new URL(login.headers.get("location"));
	assert.equal(authorization.origin, "https://accounts.google.com");
	assert.equal(authorization.searchParams.get("scope"), "openid email profile");
	assert.equal(authorization.searchParams.get("redirect_uri"), `${baseURL}/api/auth/callback`);
	assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
	const startCookie = login.headers.get("set-cookie")?.split(";")[0];
	assert.ok(startCookie?.startsWith("kerkrader_admin="));
	assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/i);
	assert.match(login.headers.get("set-cookie") ?? "", /SameSite=Lax/i);

	await provider.configure({
		issuer: "https://accounts.google.com",
		nonce: authorization.searchParams.get("nonce"),
		codeChallenge: authorization.searchParams.get("code_challenge"),
	});
	const callback = await fetch(
		`${baseURL}/api/auth/callback?code=mock-code&state=${authorization.searchParams.get("state")}`,
		{ redirect: "manual", headers: { cookie: startCookie } },
	);
	assert.equal(callback.status, 302);
	assert.equal(callback.headers.get("location"), "/admin");
	const adminCookie = callback.headers.get("set-cookie")?.split(";")[0];
	assert.ok(adminCookie?.startsWith("kerkrader_admin="));

	const sessionResponse = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(sessionResponse.status, 200);
	assert.match(sessionResponse.headers.get("cache-control") ?? "", /no-store/);
	const session = await sessionResponse.json();
	assert.deepEqual(session.identity, {
		email: "admin@example.test",
		name: "Mock Admin",
	});
	assert.ok(session.csrfToken);
	assert.ok(session.expiresAt > Date.now());
	assert.ok(!JSON.stringify(session).includes("test-access-token"));

	const crossOriginLogout = await fetch(`${baseURL}/api/auth/logout`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: "https://attacker.example",
			"x-csrf-token": session.csrfToken,
		},
	});
	assert.equal(crossOriginLogout.status, 403);
	const stillAuthenticated = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(stillAuthenticated.status, 200);

	const revokedPort = await freePort();
	const revokedServer = startNuxt(revokedPort, {
		...env,
		NUXT_ADMIN_EMAILS: "other@example.test",
		NUXT_IGNORE_LOCK: "1",
	});
	const revokedBaseURL = `http://localhost:${revokedPort}`;
	let revoked;
	const revokedDeadline = Date.now() + 120_000;
	while (Date.now() < revokedDeadline) {
		if (revokedServer.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			revoked = await fetch(`${revokedBaseURL}/api/admin/session`, {
				headers: { cookie: adminCookie },
			});
			if (revoked.status === 403) break;
		} catch {
			// The restarted server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	await stopNuxt(revokedServer);
	assert.equal(revoked?.status, 403);
	const logout = await fetch(`${baseURL}/api/auth/logout`, {
		method: "POST",
		headers: {
			cookie: `${adminCookie}; kerkrader_session=anonymous-game-cookie`,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
		},
	});
	assert.equal(logout.status, 200);
	assert.equal((await logout.json()).loggedOut, true);
	const logoutCookie = logout.headers.get("set-cookie") ?? "";
	assert.match(logoutCookie, /kerkrader_admin=;/);
	assert.ok(!logoutCookie.includes("kerkrader_session="));
});
