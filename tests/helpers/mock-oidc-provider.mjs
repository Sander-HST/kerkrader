import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { calculatePKCECodeChallenge } from "openid-client";

export async function startMockOidcProvider({ google = false } = {}) {
	const { privateKey, publicKey } = await generateKeyPair("RS256", {
		modulusLength: 2048,
	});
	const jwk = await exportJWK(publicKey);
	jwk.kid = "test-key";
	jwk.use = "sig";
	jwk.alg = "RS256";
	let issuer;
	const idTokenIssuer = google ? "https://accounts.google.com" : undefined;
	const authorizationEndpoint = google
		? "https://accounts.google.com/o/oauth2/v2/auth"
		: undefined;
	const tokenEndpoint = google ? "https://oauth2.googleapis.com/token" : undefined;
	const jwksEndpoint = google
		? "https://www.googleapis.com/oauth2/v3/certs"
		: undefined;
	let current = {
		issuer: idTokenIssuer,
		audience: "admin-test-client",
		email: "admin@example.test",
		emailVerified: true,
		nonce: "",
		codeVerifier: "",
		codeChallenge: "",
		subject: "mock-google-subject",
	};
	let lastTokenRequest;
	const server = createServer(async (request, response) => {
		const url = new URL(request.url, issuer);
		if (url.pathname === "/.well-known/openid-configuration") {
			response.writeHead(200, { "content-type": "application/json" });
			response.end(JSON.stringify({
				issuer: current.issuer || issuer,
				authorization_endpoint: authorizationEndpoint || `${issuer}/authorize`,
				token_endpoint: tokenEndpoint || `${issuer}/token`,
				jwks_uri: jwksEndpoint || `${issuer}/jwks`,
				response_types_supported: ["code"],
				subject_types_supported: ["public"],
				id_token_signing_alg_values_supported: ["RS256"],
				token_endpoint_auth_methods_supported: ["client_secret_post"],
			}));
			return;
		}
		if (url.pathname === "/jwks") {
			response.writeHead(200, { "content-type": "application/json" });
			response.end(JSON.stringify({ keys: [jwk] }));
			return;
		}
		if (url.pathname === "/__configure" && request.method === "POST") {
			let body = "";
			for await (const chunk of request) body += chunk;
			current = { ...current, ...JSON.parse(body) };
			response.writeHead(204);
			response.end();
			return;
		}
		if (url.pathname !== "/token" || request.method !== "POST") {
			response.writeHead(404);
			response.end();
			return;
		}
		let body = "";
		for await (const chunk of request) body += chunk;
		const parameters = new URLSearchParams(body);
		lastTokenRequest = Object.fromEntries(parameters);
		if (
			parameters.get("client_id") !== "admin-test-client" ||
			parameters.get("client_secret") !== "test-client-secret" ||
			(current.codeVerifier &&
				parameters.get("code_verifier") !== current.codeVerifier) ||
			(current.codeChallenge &&
				await calculatePKCECodeChallenge(parameters.get("code_verifier")) !==
					current.codeChallenge)
		) {
			response.writeHead(400, { "content-type": "application/json" });
			response.end(JSON.stringify({ error: "invalid_grant" }));
			return;
		}
		const now = Math.floor(Date.now() / 1000);
		const idToken = await new SignJWT({
			iss: current.issuer || issuer,
			aud: current.audience,
			sub: current.subject,
			nonce: current.nonce,
			email: current.email,
			email_verified: current.emailVerified,
			name: "Mock Admin",
		})
			.setProtectedHeader({ alg: "RS256", kid: jwk.kid })
			.setIssuedAt(now)
			.setExpirationTime(now + 300)
			.sign(privateKey);
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({
			access_token: "test-access-token",
			token_type: "Bearer",
			expires_in: 300,
			id_token: idToken,
		}));
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	const address = server.address();
	issuer = `http://127.0.0.1:${address.port}`;

	return {
		issuer,
		setTransaction(transaction, overrides = {}) {
			current = {
				...current,
				nonce: transaction.nonce,
				codeVerifier: transaction.codeVerifier,
				...overrides,
			};
		},
		async configure(transaction) {
			const response = await fetch(`${issuer}/__configure`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(transaction),
			});
			if (!response.ok) throw new Error("Mock provider configuration failed.");
		},
		getLastTokenRequest() {
			return lastTokenRequest;
		},
		close: () => new Promise((resolve, reject) => {
			server.close((error) => error ? reject(error) : resolve());
		}),
	};
}
