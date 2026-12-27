const mockOrigin = process.env.MOCK_GOOGLE_ORIGIN;
if (!mockOrigin) throw new Error("MOCK_GOOGLE_ORIGIN is required by the test preload.");

const originalFetch = globalThis.fetch;
const endpoints = new Map([
	["https://accounts.google.com/.well-known/openid-configuration", "/.well-known/openid-configuration"],
	["https://oauth2.googleapis.com/token", "/token"],
	["https://www.googleapis.com/oauth2/v3/certs", "/jwks"],
]);

globalThis.fetch = (input, init) => {
	const requestURL = input instanceof Request ? input.url : String(input);
	const path = endpoints.get(new URL(requestURL).origin + new URL(requestURL).pathname);
	if (!path) return originalFetch(input, init);
	const target = new URL(path, mockOrigin);
	return input instanceof Request
		? originalFetch(new Request(target, input))
		: originalFetch(target, init);
};

