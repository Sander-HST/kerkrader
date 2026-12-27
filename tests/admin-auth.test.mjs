import assert from "node:assert/strict";
import test from "node:test";
import * as oidc from "openid-client";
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
