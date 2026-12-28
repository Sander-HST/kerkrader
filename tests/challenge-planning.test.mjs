import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { resolve } from "node:path";

globalThis.defineEventHandler = (handler) => handler;
globalThis.useRuntimeConfig = () => ({ dynamodbUseLocal: "true" });

const mocks = {
	h3: `
		export const readBody = async event => event.body;
		export const createError = ({ statusCode, statusMessage }) => Object.assign(new Error(statusMessage), { statusCode, statusMessage });
	`,
	repository: `
		export const getChallenge = (...args) => globalThis.planningTest.get(...args);
		export const saveChallengeDraft = (...args) => globalThis.planningTest.save(...args);
		export const publishChallenge = (...args) => globalThis.planningTest.publish(...args);
	`,
	auth: `export const requireAdmin = event => {
		if (!event.authorized) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
	};`,
	generator: `export const generateChallengeRounds = (...args) => globalThis.planningTest.generate(...args);`,
	management: `export const buildPublishedChallengeSnapshot = (...args) => globalThis.planningTest.snapshot(...args);`,
};

async function loadHandler(file) {
	const result = await build({
		entryPoints: [resolve(`server/api/admin/challenges/${file}.post.ts`)],
		bundle: true,
		platform: "node",
		format: "esm",
		write: false,
		plugins: [{
			name: "planning-test-dependencies",
			setup(build) {
				build.onResolve({ filter: /^(h3|.*\/(challenges|admin-auth|challenge-generator|challenge-management))$/ }, (args) => {
					const name = args.path === "h3" ? "h3"
						: args.path.endsWith("/challenges") ? "repository"
							: args.path.endsWith("/admin-auth") ? "auth"
								: args.path.endsWith("/challenge-generator") ? "generator" : "management";
					return { path: name, namespace: "planning-mock" };
				});
				build.onLoad({ filter: /.*/, namespace: "planning-mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
			},
		}],
	});
	const url = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
	return (await import(url)).default;
}

const generate = await loadHandler("generate");
const bulkPublish = await loadHandler("bulk-publish");
const rounds = Array.from({ length: 5 }, (_, index) => ({ churchId: `church-${index}`, photoId: null }));
const date = (day) => `2099-01-${String(day).padStart(2, "0")}`;
const request = (body) => ({ authorized: true, body });

function setup(initial = []) {
	const records = new Map(initial.map((record) => [record.id, structuredClone(record)]));
	const state = {
		records,
		generated: [],
		async get(id) { return records.get(id); },
		async generate(id) { state.generated.push(id); return rounds; },
		async save(draft) {
			if (records.has(draft.id)) throw Object.assign(new Error("conflict"), { statusCode: 409 });
			const saved = { ...draft, version: 1 };
			records.set(saved.id, saved);
			return saved;
		},
		async snapshot(challenge) { return [challenge.id]; },
		async publish(challenge, version) {
			if (records.get(challenge.id)?.version !== version) throw Object.assign(new Error("conflict"), { statusCode: 409 });
			records.set(challenge.id, { ...challenge, status: "published", version: version + 1 });
		},
	};
	globalThis.planningTest = state;
	return state;
}

test("both planning mutations authorize before validating or writing", async () => {
	setup();
	for (const handler of [generate, bulkPublish]) {
		await assert.rejects(handler({ authorized: false, body: {} }), { statusCode: 401 });
	}
});

test("generation validates whole range before writing, including leap days and the 90-day limit", async () => {
	const state = setup();
	for (const body of [
		{ startDate: "2099-02-29", endDate: "2099-03-01" },
		{ startDate: date(2), endDate: date(1) },
		{ startDate: "2099-01-01", endDate: "2099-04-01" },
		{ startDate: date(1), endDate: date(1), extra: true },
	]) await assert.rejects(generate(request(body)), { statusCode: 400 });
	assert.equal(state.records.size, 0);
	const result = await generate(request({ startDate: "2099-01-01", endDate: "2099-03-31" }));
	assert.equal(result.results.length, 90);
	assert.equal(result.results.at(-1).date, "2099-03-31");
});

test("generation skips existing drafts and publications, including on retries and conditional create races", async () => {
	const manual = { id: date(1), status: "draft", version: 4, rounds: [{ churchId: "manual", photoId: null }] };
	const state = setup([manual, { id: date(2), status: "published", version: 3, rounds }]);
	const result = await generate(request({ startDate: date(1), endDate: date(3) }));
	assert.deepEqual(result.results.map((item) => item.status), ["skipped", "skipped", "generated"]);
	assert.deepEqual(state.records.get(date(1)), manual);
	assert.deepEqual(state.generated, [date(3)]);
	const retry = await generate(request({ startDate: date(1), endDate: date(3) }));
	assert.deepEqual(retry.results.map((item) => item.status), ["skipped", "skipped", "skipped"]);

	state.save = async (draft) => {
		state.records.set(draft.id, { ...manual, id: draft.id });
		throw Object.assign(new Error("conflict"), { statusCode: 409 });
	};
	const race = await generate(request({ startDate: date(4), endDate: date(4) }));
	assert.equal(race.results[0].status, "skipped");
	assert.equal(state.records.get(date(4)).rounds[0].churchId, "manual");
});

test("generation reports individual failures and continues without exposing internal errors", async () => {
	const state = setup();
	state.generate = async (id) => {
		if (id === date(1)) throw new Error("private backend details");
		if (id === date(3)) assert.equal(state.records.get(date(2))?.status, "draft");
		return rounds;
	};
	const { results } = await generate(request({ startDate: date(1), endDate: date(3) }));
	assert.equal(results[0].status, "error");
	assert.doesNotMatch(results[0].message, /private backend/);
	assert.equal(results[1].status, "generated");
	assert.equal(results[2].status, "generated");
});

test("bulk publication requires explicit confirmation, unique dates and valid versions", async () => {
	const state = setup();
	for (const body of [
		{ entries: [{ date: date(1), version: 1 }] },
		{ confirmed: true, entries: [{ date: date(1), version: 1 }, { date: date(1), version: 1 }] },
		{ confirmed: true, entries: [{ date: date(1), version: 0 }] },
		{ confirmed: true, entries: Array.from({ length: 91 }, () => ({ date: date(1), version: 1 })) },
	]) await assert.rejects(bulkPublish(request(body)), { statusCode: 400 });
	assert.equal(state.records.size, 0);
});

test("bulk publication checks versions, isolates failures, and safely skips published retries", async () => {
	const state = setup([1, 2, 3].map((day) => ({ id: date(day), status: "draft", version: 1, rounds })));
	state.records.get(date(2)).version = 2;
	state.snapshot = async (challenge) => {
		if (challenge.id === date(3)) throw Object.assign(new Error("invalid"), { statusCode: 400, statusMessage: "Ongeldige kerk." });
		return [];
	};
	const body = { confirmed: true, entries: [1, 2, 3].map((day) => ({ date: date(day), version: 1 })) };
	const { results } = await bulkPublish(request(body));
	assert.deepEqual(results.map((item) => item.status), ["published", "error", "error"]);
	assert.equal(state.records.get(date(2)).status, "draft");
	assert.equal(state.records.get(date(3)).status, "draft");
	assert.equal(results[2].message, "Ongeldige kerk.");
	const retry = await bulkPublish(request(body));
	assert.equal(retry.results[0].status, "skipped");
});

test("bulk publication cannot overwrite a draft edited after its snapshot was built", async () => {
	const state = setup([{ id: date(1), status: "draft", version: 1, rounds }]);
	state.snapshot = async () => {
		state.records.set(date(1), { id: date(1), status: "draft", version: 2, rounds: [{ churchId: "edited", photoId: null }] });
		return [];
	};
	const { results } = await bulkPublish(request({ confirmed: true, entries: [{ date: date(1), version: 1 }] }));
	assert.equal(results[0].status, "error");
	assert.equal(state.records.get(date(1)).rounds[0].churchId, "edited");
});
