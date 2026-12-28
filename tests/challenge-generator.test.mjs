import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
	resolve(specifier, context, nextResolve) {
		try {
			return nextResolve(specifier, context);
		} catch (error) {
			if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".") || /\.[a-z]+$/i.test(specifier)) throw error;
			return nextResolve(`${specifier}.ts`, context);
		}
	},
});

const config = {
	awsRegion: "eu-west-1",
	dynamodbChurchesTable: "churches",
	dynamodbChallengesTable: "challenges",
	dynamodbUseLocal: false,
};
globalThis.useRuntimeConfig = () => config;

const { dynamoDbDocumentClient, dynamoDbClient } = await import("../server/utils/dynamodb.ts");
const { generateChallengeRounds } = await import("../server/utils/challenge-generator.ts");
const { buildPublishedChallengeSnapshot } = await import("../server/utils/challenge-management.ts");
const originalSend = dynamoDbDocumentClient.send;
const event = {};
const date = "2030-06-15";
const photoId = "4ecb7e5d-24b1-4efb-a096-22f8d32747c1";
const key = `media/churches/${photoId}`;

function church(id, lat = 52, difficulty = 3) {
	return {
		id,
		name: `Church ${id}`,
		location: "Nederland",
		coordinates: { lat, lng: 5 },
		clue: "Clue",
		historicalDescription: "History",
		enabled: true,
		mediaKey: `${key}/thumbnail.webp`,
		management: {
			status: "available",
			place: "Town",
			country: "Nederland",
			address: "",
			difficulty,
			tags: [],
			photos: [{
				id: photoId,
				originalKey: `${key}/original.webp`,
				thumbnailKey: `${key}/thumbnail.webp`,
				source: "Source",
				creator: "Creator",
				license: "Permission",
				attribution: "Credit",
				description: "Description",
			}],
			primaryPhotoId: photoId,
			version: 1,
		},
	};
}

function challenge(id, churchIds, status = "draft") {
	return { id, status, rounds: churchIds.map((churchId) => ({ churchId, photoId: null })) };
}

function mockScans(churches, challenges) {
	const requests = [];
	dynamoDbDocumentClient.send = async (command) => {
		const input = command.input;
		requests.push(input);
		const items = input.TableName === "churches" ? churches : challenges;
		if (input.Key) return { Item: items.find(({ id }) => id === input.Key.id) };
		const start = input.ExclusiveStartKey?.offset ?? 0;
		return { Items: items.slice(start, start + 3), ...(items.length > start + 3 ? { LastEvaluatedKey: { offset: start + 3 } } : {}) };
	};
	return requests;
}

test.after(() => {
	dynamoDbDocumentClient.send = originalSend;
	dynamoDbClient.destroy();
	delete globalThis.useRuntimeConfig;
});

test("selection is deterministic across scan order and pages, and ignores the target date", async () => {
	const churches = Array.from({ length: 6 }, (_, index) => church(`church-${index}`, 50 + index / 2, index % 5 + 1));
	const requests = mockScans(churches, [challenge(date, ["church-0"])]);
	const first = await generateChallengeRounds(date, event);
	assert.equal(first.length, 5);
	assert.equal(new Set(first.map((round) => round.churchId)).size, 5);
	assert.ok(first.every((round) => round.photoId === null));
	assert.ok(requests.some((request) => request.ExclusiveStartKey && request.TableName === "churches"));
	const snapshot = await buildPublishedChallengeSnapshot({ rounds: first }, event, false);
	assert.deepEqual(snapshot.map(({ id }) => id), first.map(({ churchId }) => churchId));
	mockScans([...churches].reverse(), []);
	assert.deepEqual(await generateChallengeRounds(date, event), first);
	await assert.rejects(generateChallengeRounds("2030-02-30", event), { statusCode: 400 });
});

test("published and planned use on either side of the date is counted, with dates deduplicated", async () => {
	const churches = Array.from({ length: 6 }, (_, index) => church(`church-${index}`));
	mockScans(churches, [
		challenge("2030-06-10", ["church-0", "church-0"], "published"),
		challenge("2030-06-16", ["church-1"]),
		challenge("2030-01-01", ["church-2"]),
		challenge("2029-01-01", ["church-3"]),
	]);
	const rounds = await generateChallengeRounds(date, event);
	assert.ok(rounds.some(({ churchId }) => churchId === "church-0"));
	assert.ok(!rounds.some(({ churchId }) => churchId === "church-1"));
});

test("automatic publication counts as usage instead of its superseded same-date draft", async () => {
	const churches = Array.from({ length: 6 }, (_, index) => church(`church-${index}`));
	mockScans(churches, [
		challenge("2030-06-14", ["church-0"]),
		{ ...challenge("2030-06-14#automatic", ["church-1"], "published"), challengeDate: "2030-06-14", source: "automatic" },
	]);
	const selected = (await generateChallengeRounds(date, event)).map(({ churchId }) => churchId);
	assert.ok(selected.includes("church-0"));
	assert.ok(!selected.includes("church-1"));
});

test("geographic and known difficulty diversity influence equal-usage selection", async () => {
	const geographic = [
		...Array.from({ length: 5 }, (_, index) => church(`near-${index}`, 52, 3)),
		church("far", 58, 3),
	];
	mockScans(geographic, []);
	const geographicRounds = await generateChallengeRounds(date, event);
	assert.ok(geographicRounds.slice(0, 2).some(({ churchId }) => churchId === "far"));

	const difficulty = Array.from({ length: 6 }, (_, index) => church(`level-${index}`, 52, index < 3 ? 1 : 5));
	mockScans(difficulty, []);
	const difficultyRounds = await generateChallengeRounds(date, event);
	const level = (id) => difficulty.find((item) => item.id === id).management.difficulty;
	assert.notEqual(level(difficultyRounds[0].churchId), level(difficultyRounds[1].churchId));
});

test("publication eligibility and local placeholder policy are shared, with explicit shortages", async () => {
	const valid = Array.from({ length: 5 }, (_, index) => church(`valid-${index}`));
	const invalid = [
		{ ...church("disabled"), enabled: false },
		{ ...church("bad-coordinates"), coordinates: { lat: 100, lng: 5 } },
		{ ...church("bad-photo"), management: { ...church("bad-photo").management, photos: [] } },
		{ ...church("bad-clue"), clue: "" },
		{ ...church("malformed-clue"), clue: null },
		{ ...church("malformed-photos"), management: { ...church("malformed-photos").management, photos: null } },
		{ ...church("malformed-photo"), management: { ...church("malformed-photo").management, photos: [null] } },
	];
	const invalidMedia = church("bad-media");
	invalidMedia.management.photos[0].thumbnailKey = "media/churches/not-opaque/thumbnail.webp";
	invalid.push(invalidMedia);
	mockScans([...valid, ...invalid], []);
	assert.deepEqual(new Set((await generateChallengeRounds(date, event)).map((round) => round.churchId)), new Set(valid.map(({ id }) => id)));
	mockScans([...valid.slice(0, 4), valid[0]], []);
	await assert.rejects(generateChallengeRounds(date, event), { statusCode: 409 });
	const placeholder = { ...valid[0], id: "rolduc" };
	delete placeholder.management;
	mockScans([...valid.slice(0, 4), placeholder], []);
	await assert.rejects(generateChallengeRounds(date, event), { statusCode: 409 });
	config.dynamodbUseLocal = true;
	try {
		assert.ok((await generateChallengeRounds(date, event)).some(({ churchId }) => churchId === "rolduc"));
		mockScans([...valid.slice(0, 4), { ...placeholder, id: "other-legacy" }], []);
		await assert.rejects(generateChallengeRounds(date, event), { statusCode: 409 });
	} finally {
		config.dynamodbUseLocal = false;
	}
});

test("unexpected catalog errors are not disguised as ineligible records", async () => {
	const broken = church("broken");
	Object.defineProperty(broken, "name", { get() { throw new Error("unexpected failure"); } });
	mockScans([broken], []);
	await assert.rejects(generateChallengeRounds(date, event), /unexpected failure/);
});
