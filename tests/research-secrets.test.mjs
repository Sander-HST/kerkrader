import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { createResearchPepperLoader } from "../server/utils/research-secrets.ts";

test("research secret loader caches valid values, fails closed and never exposes provider errors", async () => {
	let now = 0;
	let calls = 0;
	let payload = JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: "p".repeat(64) });
	const load = createResearchPepperLoader(async () => {
		calls++;
		if (payload instanceof Error) throw payload;
		return payload;
	}, () => now);
	const [first, second] = await Promise.all([load("research"), load("research")]);
	assert.equal(first, second);
	assert.equal(calls, 1);
	now += 300_000;
	for (const bad of [undefined, "not json", "{}", JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: "x" }), JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: `x${" ".repeat(31)}x` }), new Error("sensitive provider error")]) {
		payload = bad;
		await assert.rejects(load("research"), (error) =>
			error.statusCode === 503 && !String(error).includes("sensitive provider error"));
	}
	payload = JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: "q".repeat(64) });
	assert.equal(await load("research"), "q".repeat(64));
	await assert.rejects(load(""), { statusCode: 503 });
});

test("production secret supports issuance, bounded authentication and revocation without exposure", async () => {
	const compiled = await build({
		entryPoints: ["server/utils/research-integration.ts"],
		bundle: true,
		platform: "node",
		format: "esm",
		write: false,
		plugins: [{
			name: "isolated-research-test",
			setup(builder) {
				builder.onResolve({ filter: /^(h3|@aws-sdk\/client-secrets-manager|\.\.\/repositories\/research-integrations)$/ }, (args) => ({
					path: args.path, namespace: "stub",
				}));
				builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
					contents: path === "h3" ? `
						export const createError = (o) => Object.assign(new Error(o.statusMessage), o);
						export const getMethod = () => "GET";
						export const getRequestHeader = (event, name) => event.headers?.[name];
						export const setResponseHeader = () => {};
					` : path === "@aws-sdk/client-secrets-manager" ? `
						export class GetSecretValueCommand { constructor(input) { this.input = input; } }
						export class SecretsManagerClient { async send(command) { return globalThis.__researchSecretFetch(command.input); } }
					` : `
						export const getResearchIntegrationRecord = async (id) => globalThis.__researchRecords.get(id);
						export const getResearchIdempotencyRecord = async (id) => globalThis.__researchRecords.get(id);
						export const consumeResearchRateLimit = async () => {};
						export const writeResearchAudit = async (audit) => globalThis.__researchAudits.push(audit);
					`,
					loader: "js",
				}));
			},
		}],
	});
	const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString("base64")}`);
	const previous = {
		env: { ...process.env },
		config: globalThis.useRuntimeConfig,
		url: globalThis.getRequestURL,
		now: Date.now,
	};
	let payload;
	let calls = 0;
	globalThis.__researchRecords = new Map();
	globalThis.__researchAudits = [];
	globalThis.__researchSecretFetch = async ({ SecretId }) => {
		assert.equal(SecretId, "research-test-secret");
		calls++;
		if (payload instanceof Error) throw payload;
		return { SecretString: payload };
	};
	process.env.NODE_ENV = "production";
	process.env.NUXT_RESEARCH_SECRET_ID = "research-test-secret";
	delete process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS;
	delete process.env.AWS_LAMBDA_FUNCTION_NAME;
	process.env.NUXT_RESEARCH_TOKEN_PEPPER = "local-must-not-be-used".repeat(3);
	globalThis.useRuntimeConfig = () => ({
		appURL: "https://example.test", dynamodbResearchIntegrationsTable: "research",
		researchTokenPepper: process.env.NUXT_RESEARCH_TOKEN_PEPPER,
	});
	globalThis.getRequestURL = () => new URL("https://example.test/api/integrations/research/churches");
	const event = { node: { req: { socket: { encrypted: true } } }, headers: {} };
	const input = { name: "test", scopes: ["churches:read"], expiresAt: Math.floor(Date.now() / 1000) + 3600, createdBy: "admin" };
	try {
		for (const bad of [undefined, "{}", JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: "short" }), new Error("provider-sensitive")]) {
			payload = bad;
			assert.equal(await mod.researchTokenPepperAvailable(event), false);
			await assert.rejects(mod.makeResearchToken(event, input), (error) =>
				error.statusCode === 503 && !String(error).includes("provider-sensitive"));
		}
		delete process.env.NUXT_RESEARCH_SECRET_ID;
		assert.equal(await mod.researchTokenPepperAvailable(event), false);
		process.env.NUXT_RESEARCH_SECRET_ID = "research-test-secret";
		payload = JSON.stringify({ NUXT_RESEARCH_TOKEN_PEPPER: "s".repeat(64) });
		const lambdaEvent = {
			node: {
				req: {
					socket: {},
					__unenv__: {
						functionName: "test",
						awsRequestId: "test-request",
						getRemainingTimeInMillis: () => 1000,
					},
				},
			},
			headers: {},
		};
		const untrustedEvent = {
			node: { req: { socket: {}, __unenv__: { functionName: "test", awsRequestId: "test", invokedFunctionArn: "arn:aws:lambda:region:account:function:test" } } },
			headers: { "x-forwarded-proto": "https" },
		};
		process.env.AWS_LAMBDA_FUNCTION_NAME = "test";
		delete process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS;
		const callsBeforeUnready = calls;
		assert.equal(await mod.researchTokenPepperAvailable(lambdaEvent), false);
		await assert.rejects(mod.makeResearchToken(lambdaEvent, input), { statusCode: 503 });
		process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS = "disabled";
		assert.equal(await mod.researchTokenPepperAvailable({
			...lambdaEvent,
			headers: { "x-forwarded-proto": "https" },
		}), false);
		process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS = "aws-api-gateway";
		assert.equal(await mod.researchTokenPepperAvailable(untrustedEvent), false);
		await assert.rejects(mod.makeResearchToken(untrustedEvent, input), { statusCode: 503 });
		const mismatchedContext = {
			...lambdaEvent,
			node: { req: { socket: { encrypted: true }, __unenv__: { ...lambdaEvent.node.req.__unenv__, functionName: "other" } } },
		};
		assert.equal(await mod.researchTokenPepperAvailable(mismatchedContext), false);
		const httpOrigin = globalThis.useRuntimeConfig;
		globalThis.useRuntimeConfig = () => ({ appURL: "http://example.test", dynamodbResearchIntegrationsTable: "research" });
		assert.equal(await mod.researchTokenPepperAvailable(lambdaEvent), false);
		globalThis.useRuntimeConfig = httpOrigin;
		assert.equal(calls, callsBeforeUnready);
		delete process.env.AWS_LAMBDA_FUNCTION_NAME;
		const insecureNonLambdaEvent = { node: { req: { socket: {} } }, headers: { "x-forwarded-proto": "https" } };
		assert.equal(await mod.researchTokenPepperAvailable(insecureNonLambdaEvent), false);
		await assert.rejects(mod.makeResearchToken(insecureNonLambdaEvent, input), { statusCode: 503 });
		assert.equal(calls, callsBeforeUnready);
		process.env.AWS_LAMBDA_FUNCTION_NAME = "test";

		const callsBeforeMissingTable = calls;
		globalThis.useRuntimeConfig = () => ({ appURL: "https://example.test", dynamodbResearchIntegrationsTable: "" });
		assert.equal(await mod.researchTokenPepperAvailable(lambdaEvent), false);
		assert.equal(calls, callsBeforeMissingTable);
		globalThis.useRuntimeConfig = () => ({ appURL: "https://example.test", dynamodbResearchIntegrationsTable: "research" });
		assert.equal(await mod.researchTokenPepperAvailable(lambdaEvent), true);
		const issued = await mod.makeResearchToken(lambdaEvent, input);
		const afterIssue = calls;
		globalThis.__researchRecords.set(issued.item.id, issued.item);
		const request = { ...lambdaEvent, headers: { authorization: "Bearer " + issued.token } };
		const read = () => mod.runResearchRequest(request, { action: "search", scope: "churches:read" }, async () => ({ result: ["bounded"] }));
		await assert.rejects(mod.runResearchRequest({
			node: untrustedEvent.node,
			headers: { authorization: request.headers.authorization, "x-forwarded-proto": "https" },
		}, { action: "search", scope: "churches:read" }, async () => ({ result: ["unexpected"] })), { statusCode: 503 });
		assert.deepEqual(await read(), ["bounded"]);
		assert.equal(calls, afterIssue);
		issued.item.revokedAt = new Date().toISOString();
		await assert.rejects(read(), { statusCode: 401 });
		const logged = JSON.stringify(globalThis.__researchAudits);
		assert.ok(!logged.includes(issued.token));
		assert.ok(!logged.includes("s".repeat(64)));
		assert.ok(!JSON.stringify(issued.item).includes("s".repeat(64)));

		const key = "commons-import-retry-0001";
		const idempotencyId = mod.researchIdempotencyId("research-token", key);
		const response = { photo: "prior-photo" };
		globalThis.__researchRecords.set(idempotencyId, { requestHash: "legacy", response, expiresAt: 200 });
		assert.deepEqual(await mod.getIdempotentResult("research-token", key, "canonical", event, 100_000, "legacy"), response);
		await assert.rejects(mod.getIdempotentResult("research-token", key, "different", event, 100_000, "other"), { statusCode: 409 });
		assert.equal(await mod.getIdempotentResult("research-token", key, "canonical", event, 200_000, "legacy"), undefined);

		process.env.NODE_ENV = "development";
		delete process.env.NUXT_RESEARCH_SECRET_ID;
		globalThis.useRuntimeConfig = () => ({
			appURL: "http://[::1]:3000", dynamodbResearchIntegrationsTable: "research",
			researchTokenPepper: process.env.NUXT_RESEARCH_TOKEN_PEPPER,
		});
		assert.equal(await mod.researchTokenPepperAvailable(event), true);
		assert.ok((await mod.makeResearchToken(event, input)).token);

		process.env.NODE_ENV = "production";
		process.env.NUXT_RESEARCH_SECRET_ID = "research-test-secret";
		process.env.AWS_LAMBDA_FUNCTION_NAME = "test";
		process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS = "aws-api-gateway";
		globalThis.useRuntimeConfig = () => ({ appURL: "https://example.test", dynamodbResearchIntegrationsTable: "research" });
		const future = Date.now() + 600_000;
		Date.now = () => future;
		payload = new Error("provider-sensitive");
		const callsBeforeOutage = calls;
		const run = (headers) => mod.runResearchRequest(
			{ ...lambdaEvent, headers },
			{ action: "search", scope: "churches:read" },
			async () => ({ result: ["unexpected"] }),
		);
		const authorization = ["Bearer", `kri_${"a".repeat(22)}.${"b".repeat(43)}`].join(" ");
		await assert.rejects(run({}), { statusCode: 401 });
		await assert.rejects(run({ authorization: "invalid" }), { statusCode: 401 });
		globalThis.getRequestURL = () => new URL("https://example.test/?token=credential");
		await assert.rejects(run({ authorization }), { statusCode: 400 });
		assert.equal(calls, callsBeforeOutage);
		globalThis.getRequestURL = () => new URL("https://example.test/api/integrations/research/churches");
		for (let i = 0; i < 300; i++) {
			await assert.rejects(run({ authorization }), { statusCode: 503 });
		}
		assert.equal(calls, callsBeforeOutage + 300);
		await assert.rejects(run({ authorization }), { statusCode: 429 });
		assert.equal(calls, callsBeforeOutage + 300);
	} finally {
		process.env = previous.env;
		globalThis.useRuntimeConfig = previous.config;
		globalThis.getRequestURL = previous.url;
		Date.now = previous.now;
		delete globalThis.__researchRecords;
		delete globalThis.__researchAudits;
		delete globalThis.__researchSecretFetch;
	}
});
