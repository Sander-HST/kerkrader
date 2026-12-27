import assert from "node:assert/strict";
import test from "node:test";
import { Configuration } from "openid-client";
import {
	assertSameOriginMutation,
	createGoogleAuthorizationRequest,
	isAdminAllowed,
	normalizeAdminEmail,
	parseAdminAllowlist,
	validateGoogleClaims,
} from "../server/utils/admin-auth.ts";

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
	const configuration = new Configuration(
		{
			issuer: "https://accounts.google.com",
			authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
			token_endpoint: "https://oauth2.googleapis.com/token",
			jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
			response_types_supported: ["code"],
			subject_types_supported: ["public"],
			id_token_signing_alg_values_supported: ["RS256"],
		},
		clientId,
		"test-client-secret",
	);
	const { url, transaction } = await createGoogleAuthorizationRequest(
		configuration,
		"http://localhost:3000/api/auth/callback",
	);
	assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3000/api/auth/callback");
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
