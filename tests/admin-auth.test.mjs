import assert from "node:assert/strict";
import test from "node:test";
import * as oidc from "openid-client";
import { build } from "esbuild";
import {
	assertSameOriginMutation,
	createGoogleAuthorizationRequest,
	exchangeGoogleAuthorizationCode,
	isAdminAllowed,
	normalizeAdminEmail,
	parseAdminAllowlist,
	validateGoogleClaims,
} from "../server/utils/admin-auth.ts";
import { startMockOidcProvider } from "./helpers/mock-oidc-provider.mjs";

const clientId = "admin-client";
const validClaims = {
	iss: "https://accounts.google.com",
	aud: clientId,
	exp: 2_000_000_000,
	sub: "google-subject",
	email: "Admin@Example.test",
	email_verified: true,
	name: "Admin",
};

test("research admission and transport fail closed before credential lookup", async () => {
	const compiled = await build({
		entryPoints: ["server/utils/research-integration.ts"],
		bundle: true,
		platform: "node",
		format: "esm",
		write: false,
		plugins: [{
			name: "research-test-stubs",
			setup(builder) {
				builder.onResolve({ filter: /^(h3|\.\.\/repositories\/research-integrations|\.\/research-secrets)$/ }, (args) => ({
					path: args.path,
					namespace: "research-test",
				}));
				builder.onLoad({ filter: /.*/, namespace: "research-test" }, (args) => ({
					contents: args.path === "h3" ? `
						export const createError = (options) => Object.assign(new Error(options.statusMessage), options);
						export const getMethod = () => "GET";
						export const getRequestHeader = (event, name) => event.headers?.[name];
						export const setResponseHeader = () => {};
					` : args.path === "./research-secrets" ? `
						export const loadResearchPepper = async () => "p".repeat(64);
					` : `
						export const getResearchIntegrationRecord = async () => { globalThis.__researchLookups++; };
						export const getResearchIdempotencyRecord = async () => undefined;
						export const consumeResearchRateLimit = async () => {};
						export const writeResearchAudit = async () => {};
					`,
					loader: "js",
				}));
			},
		}],
	});
	const moduleURL = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString("base64")}`;
	const { runResearchRequest, readBoundedJsonBody } = await import(moduleURL);
	const previous = {
		nodeEnv: process.env.NODE_ENV,
		pepper: process.env.NUXT_RESEARCH_TOKEN_PEPPER,
		secretId: process.env.NUXT_RESEARCH_SECRET_ID,
		trusted: process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS,
		functionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
		useRuntimeConfig: globalThis.useRuntimeConfig,
		getRequestURL: globalThis.getRequestURL,
		now: Date.now,
	};
	const pepper = "p".repeat(64);
	process.env.NODE_ENV = "production";
	process.env.NUXT_RESEARCH_TOKEN_PEPPER = pepper;
	process.env.NUXT_RESEARCH_SECRET_ID = "test-secret";
	process.env.AWS_LAMBDA_FUNCTION_NAME = "research-test";
	process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS = "aws-api-gateway";
	globalThis.useRuntimeConfig = () => ({
		appURL: "https://example.test",
		dynamodbResearchIntegrationsTable: "test",
		researchTokenPepper: pepper,
	});
	globalThis.getRequestURL = () => new URL("https://example.test/");
	globalThis.__researchLookups = 0;
	Date.now = () => 1_800_000_000_000;
	const headers = {
		authorization: "Bearer " + "kri_" + "A".repeat(22) + "." + "B".repeat(43),
		"x-forwarded-proto": "https",
	};
	const request = (nodeRequest) => runResearchRequest(
		{ node: { req: nodeRequest }, headers },
		{ action: "transport-test", scope: "churches:read" },
		async () => ({ result: "unexpected" }),
	);
	try {
		await assert.rejects(request({ socket: {} }), { statusCode: 503 });
		assert.equal(globalThis.__researchLookups, 0);
		const lambda = {
			socket: {},
			__unenv__: {
				functionName: "research-test",
				awsRequestId: "request",
				invokedFunctionArn: "arn:aws:lambda:region:account:function:research-test",
			},
		};
		delete process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS;
		await assert.rejects(request(lambda), { statusCode: 503 });
		process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS = "aws-api-gateway";
		await assert.rejects(request(lambda), { statusCode: 503 });
		await assert.rejects(request({ ...lambda, socket: { encrypted: true } }), { statusCode: 503 });
		await assert.rejects(request({ socket: { encrypted: true } }), { statusCode: 503 });
		assert.equal(globalThis.__researchLookups, 0);
		delete process.env.AWS_LAMBDA_FUNCTION_NAME;
		await assert.rejects(request({ ...lambda, socket: { encrypted: true } }), { statusCode: 503 });
		await assert.rejects(request({ socket: { encrypted: true } }), { statusCode: 401 });
		assert.deepEqual(await readBoundedJsonBody({
			node: { req: { __unenv__: {}, body: '{"ok":true}' } },
			headers: { "content-type": "application/json" },
		}), { ok: true });
		await assert.rejects(readBoundedJsonBody({
			node: { req: { __unenv__: {}, body: "x".repeat(33) } },
			headers: { "content-type": "application/json" },
		}, 32), { statusCode: 413 });
		for (let index = 0; index < 305; index += 1) {
			await assert.rejects(request({ socket: { encrypted: true } }), (error) => [401, 429].includes(error.statusCode));
		}
		assert.equal(globalThis.__researchLookups, 300);
		await assert.rejects(request({ socket: { encrypted: true } }), { statusCode: 429 });
		assert.equal(globalThis.__researchLookups, 300);
	} finally {
		for (const [name, value] of [
			["NODE_ENV", previous.nodeEnv],
			["NUXT_RESEARCH_TOKEN_PEPPER", previous.pepper],
			["NUXT_RESEARCH_SECRET_ID", previous.secretId],
			["NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS", previous.trusted],
			["AWS_LAMBDA_FUNCTION_NAME", previous.functionName],
		]) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		globalThis.useRuntimeConfig = previous.useRuntimeConfig;
		globalThis.getRequestURL = previous.getRequestURL;
		Date.now = previous.now;
		delete globalThis.__researchLookups;
	}
});

test("admin allowlist normalizes exact addresses and fails closed", () => {
	assert.equal(normalizeAdminEmail("  Admin@Example.test "), "admin@example.test");
	assert.deepEqual(
		parseAdminAllowlist(" ADMIN@example.test, ,second@example.test "),
		new Set(["admin@example.test", "second@example.test"]),
	);
	assert.equal(isAdminAllowed("admin@example.test", ""), false);
	assert.equal(isAdminAllowed("admin@sub.example.test", "@example.test"), false);
	assert.equal(isAdminAllowed(" Admin@Example.test ", "admin@example.test"), true);
	assert.equal(isAdminAllowed("admin@example.test", "other@example.test"), false);
});

test("Google claims require expected issuer, audience, expiry and verified email", () => {
	assert.deepEqual(validateGoogleClaims(validClaims, clientId, 1_900_000_000), {
		sub: "google-subject",
		email: "admin@example.test",
		name: "Admin",
	});
	for (const claims of [
		{ ...validClaims, iss: "https://attacker.example" },
		{ ...validClaims, aud: "another-client" },
		{ ...validClaims, aud: [clientId, "another-client"], azp: "another-client" },
		{ ...validClaims, exp: 1_800_000_000 },
		{ ...validClaims, email_verified: false },
		{ ...validClaims, email: undefined },
		{ ...validClaims, sub: "" },
	]) {
		assert.throws(
			() => validateGoogleClaims(claims, clientId, 1_900_000_000),
			{ statusCode: 403 },
		);
	}
	assert.throws(() => validateGoogleClaims(undefined, clientId), { statusCode: 403 });
});

test("authorization requests use OIDC scopes, state, nonce and PKCE S256", async () => {
	const provider = await startMockOidcProvider();
	try {
		const configuration = await oidc.discovery(
			new URL(provider.issuer),
			"admin-test-client",
			"test-client-secret",
			undefined,
			{ execute: [oidc.allowInsecureRequests] },
		);
		const redirectURI = `${provider.issuer}/api/auth/callback`;
		const { url, transaction } = await createGoogleAuthorizationRequest(
			configuration,
			redirectURI,
		);
		provider.setTransaction(transaction);
		assert.equal(url.searchParams.get("redirect_uri"), redirectURI);
		assert.equal(url.searchParams.get("scope"), "openid email profile");
		assert.equal(url.searchParams.get("response_type"), "code");
		assert.equal(url.searchParams.get("state"), transaction.state);
		assert.equal(url.searchParams.get("nonce"), transaction.nonce);
		assert.equal(url.searchParams.get("code_challenge_method"), "S256");
		assert.ok(url.searchParams.get("code_challenge"));
		assert.ok(transaction.state.length >= 32);
		assert.ok(transaction.nonce.length >= 32);
		assert.ok(transaction.codeVerifier.length >= 43);
		assert.ok(transaction.expiresAt > Date.now());

		const callback = new URL(`${redirectURI}?code=mock-code&state=${transaction.state}`);
		const tokens = await exchangeGoogleAuthorizationCode(configuration, callback, transaction);
		assert.equal(tokens.claims().email_verified, true);
		assert.equal(tokens.claims().email, "admin@example.test");
		await assert.rejects(
			exchangeGoogleAuthorizationCode(
				configuration,
				new URL(`${redirectURI}?code=mock-code&state=wrong-state`),
				transaction,
			),
		);
		await assert.rejects(
			exchangeGoogleAuthorizationCode(
				configuration,
				callback,
				{ ...transaction, nonce: "wrong-nonce" },
			),
		);
	} finally {
		await provider.close();
	}
});

test("mutations require the exact same origin and session CSRF token", () => {
	const expectedOrigin = "https://kerkrader.nl";
	assert.doesNotThrow(() =>
		assertSameOriginMutation("GET", undefined, expectedOrigin, undefined, undefined),
	);
	assert.doesNotThrow(() =>
		assertSameOriginMutation(
			"POST",
			expectedOrigin,
			expectedOrigin,
			"csrf",
			"csrf",
		),
	);
	for (const args of [
		["POST", undefined, expectedOrigin, "csrf", "csrf"],
		["POST", "https://evil.example", expectedOrigin, "csrf", "csrf"],
		["POST", expectedOrigin, expectedOrigin, "wrong", "csrf"],
		["DELETE", expectedOrigin, expectedOrigin, undefined, "csrf"],
	]) {
		assert.throws(() => assertSameOriginMutation(...args), { statusCode: 403 });
	}
});
