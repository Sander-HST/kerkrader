import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, beforeEach, test } from "node:test";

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

const endpoint = process.env.NUXT_DYNAMODB_ENDPOINT || process.env.DYNAMODB_ENDPOINT || "http://127.0.0.1:8000";
const endpointURL = new URL(endpoint);
if (endpointURL.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(endpointURL.hostname)) {
	throw new Error("Challenge fallback integration tests only accept a loopback DynamoDB Local endpoint.");
}

let tableSequence = 0;
const config = {
	awsRegion: "eu-west-1",
	dynamodbEndpoint: endpoint,
	dynamodbUseLocal: true,
	dynamodbChurchesTable: "",
	dynamodbChallengesTable: "",
	dynamodbSessionsTable: "",
};
globalThis.useRuntimeConfig = () => config;
globalThis.createError = (await import("h3")).createError;
globalThis.getCookie = () => undefined;
globalThis.setCookie = () => {};
globalThis.getRequestURL = () => new URL("http://localhost");

const {
	CreateTableCommand,
	DeleteTableCommand,
	DynamoDBClient,
	waitUntilTableExists,
} = await import("@aws-sdk/client-dynamodb");
const { GetCommand, PutCommand, TransactWriteCommand } = await import("@aws-sdk/lib-dynamodb");
const controlClient = new DynamoDBClient({
	endpoint,
	region: config.awsRegion,
	credentials: { accessKeyId: "local", secretAccessKey: "local" },
});
const { dynamoDbClient, dynamoDbDocumentClient } = await import("../server/utils/dynamodb.ts");
const {
	getChallenge,
	getPublishedChallengeUsage,
	listChallengesForMonth,
	publishAutomaticChallenge,
	publishChallenge,
	saveChallengeDraft,
} = await import("../server/repositories/challenges.ts");
const { daily, startGame } = await import("../server/utils/game.ts");
const { buildPublishedChallengeSnapshot } = await import("../server/utils/challenge-management.ts");
const { getAmsterdamDate } = await import("../app/game/dailyDate.ts");

const event = {};
const date = getAmsterdamDate();
const emptyDraftRounds = Array.from({ length: 5 }, () => ({ churchId: null, photoId: null }));

function nextTableNames() {
	const unique = `${Date.now()}-${process.pid}-${++tableSequence}`;
	config.dynamodbChurchesTable = `test-fallback-churches-${unique}`;
	config.dynamodbChallengesTable = `test-fallback-challenges-${unique}`;
	config.dynamodbSessionsTable = `test-fallback-sessions-${unique}`;
	return [config.dynamodbChurchesTable, config.dynamodbChallengesTable, config.dynamodbSessionsTable];
}

async function createTable(TableName) {
	await controlClient.send(new CreateTableCommand({
		TableName,
		AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
		KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
		BillingMode: "PAY_PER_REQUEST",
	}));
	await waitUntilTableExists({ client: controlClient }, { TableName });
}

async function createTables() {
	for (const tableName of nextTableNames()) await createTable(tableName);
}

async function deleteTables() {
	for (const TableName of [
		config.dynamodbChurchesTable,
		config.dynamodbChallengesTable,
		config.dynamodbSessionsTable,
	]) {
		try {
			await controlClient.send(new DeleteTableCommand({ TableName }));
		} catch (error) {
			if (error.name !== "ResourceNotFoundException") throw error;
		}
	}
}

function church(index) {
	const suffix = String(index + 1).padStart(12, "0");
	const photoId = `00000000-0000-4000-8000-${suffix}`;
	const mediaPrefix = `media/churches/${photoId}`;
	return {
		id: `fallback-church-${index}`,
		name: `Fallback church ${index}`,
		location: "Nederland",
		coordinates: { lat: 50 + index, lng: 4 + index / 10 },
		clue: `Clue ${index}`,
		historicalDescription: `History ${index}`,
		mediaKey: `${mediaPrefix}/thumbnail.webp`,
		enabled: true,
		management: {
			status: "available",
			place: "Nederland",
			country: "Nederland",
			address: "",
			difficulty: index % 5 + 1,
			tags: [],
			photos: [{
				id: photoId,
				originalKey: `${mediaPrefix}/original.webp`,
				thumbnailKey: `${mediaPrefix}/thumbnail.webp`,
				source: "Integration fixture",
				creator: "Integration fixture",
				license: "Permission",
				attribution: "Integration fixture",
				description: "Integration fixture",
			}],
			primaryPhotoId: photoId,
			version: 1,
		},
	};
}

async function seedChurches(count = 6) {
	const churches = Array.from({ length: count }, (_, index) => church(index));
	for (const item of churches) {
		await dynamoDbDocumentClient.send(new PutCommand({
			TableName: config.dynamodbChurchesTable,
			Item: item,
		}));
	}
	return churches;
}

async function saveDraft(rounds = emptyDraftRounds) {
	const timestamp = new Date().toISOString();
	return saveChallengeDraft({
		id: date,
		status: "draft",
		version: 0,
		rounds,
		createdAt: timestamp,
		updatedAt: timestamp,
	}, null, event);
}

async function buildSnapshot(rounds) {
	return buildPublishedChallengeSnapshot({
		id: date,
		status: "draft",
		version: 1,
		rounds,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	}, event, false);
}

async function rawChallenge(id) {
	const result = await dynamoDbDocumentClient.send(new GetCommand({
		TableName: config.dynamodbChallengesTable,
		Key: { id },
		ConsistentRead: true,
	}));
	return result.Item;
}

beforeEach(createTables);
afterEach(deleteTables);
after(async () => {
	controlClient.destroy();
	dynamoDbClient.destroy();
	delete globalThis.useRuntimeConfig;
	delete globalThis.createError;
	delete globalThis.getCookie;
	delete globalThis.setCookie;
	delete globalThis.getRequestURL;
});

test("concurrent daily and start calls freeze one automatic winner without replacing a manual draft", async () => {
	await seedChurches();
	const originalDraft = await saveDraft();

	const [firstDaily, secondDaily, firstStart, secondStart] = await Promise.all([
		daily(event),
		daily(event),
		startGame(event),
		startGame(event),
	]);
	assert.deepEqual(firstDaily.churches, secondDaily.churches);
	assert.deepEqual(firstStart.churchIds, firstDaily.challenge.churchIds);
	assert.deepEqual(secondStart.churchIds, firstDaily.challenge.churchIds);

	const automatic = await getChallenge(date, event);
	assert.equal(automatic.status, "published");
	assert.equal(automatic.source, "automatic");
	assert.equal(automatic.id, date);
	assert.equal((await rawChallenge(`${date}#automatic`)).status, "published");
	const preservedDraft = await rawChallenge(date);
	assert.equal(preservedDraft.status, "draft");
	assert.equal(preservedDraft.version, originalDraft.version);
	assert.deepEqual(preservedDraft.rounds, originalDraft.rounds);

	const calendar = await listChallengesForMonth(date.slice(0, 7), event);
	assert.equal(calendar.length, 1);
	assert.equal(calendar[0].id, date);
	assert.equal(calendar[0].source, "automatic");
	const usage = await getPublishedChallengeUsage(event);
	for (const churchId of new Set(automatic.rounds.map((round) => round.churchId))) {
		assert.deepEqual(usage.get(churchId), { count: 1, lastDate: date });
	}

	const frozenChurches = firstDaily.churches;
	const changed = await rawChallenge(`${date}#automatic`);
	const changedChurch = await dynamoDbDocumentClient.send(new GetCommand({
		TableName: config.dynamodbChurchesTable,
		Key: { id: automatic.rounds[0].churchId },
		ConsistentRead: true,
	}));
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: config.dynamodbChurchesTable,
		Item: {
			...changedChurch.Item,
			clue: "Catalog changed after publication",
			management: { ...changedChurch.Item.management, version: 2 },
		},
	}));
	assert.equal(changed.status, "published");
	assert.deepEqual((await daily(event)).churches, frozenChurches);
});

test("manual publish and automatic fallback are mutually exclusive DynamoDB transactions", async () => {
	const churches = await seedChurches();
	const rounds = churches.slice(0, 5).map(({ id }) => ({ churchId: id, photoId: null }));
	const draft = await saveDraft(rounds);
	const manualSnapshot = await buildSnapshot(rounds);

	let autoReady;
	let adminReady;
	let releaseTransactions;
	const autoReached = new Promise((resolve) => { autoReady = resolve; });
	const adminReached = new Promise((resolve) => { adminReady = resolve; });
	const transactionGate = new Promise((resolve) => { releaseTransactions = resolve; });
	const originalSend = dynamoDbDocumentClient.send;
	dynamoDbDocumentClient.send = async function (command, options) {
		if (command instanceof TransactWriteCommand) {
			const puts = command.input.TransactItems.flatMap((item) => item.Put ? [item.Put.Item] : []);
			if (puts.some((item) => item.id === `${date}#automatic`)) {
				autoReady();
				await transactionGate;
			} else if (puts.some((item) => item.id === date && item.status === "published")) {
				adminReady();
				await transactionGate;
			}
		}
		return originalSend.call(this, command, options);
	};

	try {
		const dailyResult = daily(event);
		await autoReached;
		const adminResult = publishChallenge(draft, draft.version, manualSnapshot, event);
		await adminReached;
		releaseTransactions();
		const [dailyOutcome, adminOutcome] = await Promise.allSettled([dailyResult, adminResult]);

		assert.equal(dailyOutcome.status, "fulfilled");
		const baseRecord = await rawChallenge(date);
		const automaticRecord = await rawChallenge(`${date}#automatic`);
		assert.equal(
			Number(baseRecord?.status === "published") + Number(automaticRecord?.status === "published"),
			1,
			"exactly one transaction must publish the date",
		);
		const winner = await getChallenge(date, event);
		assert.equal(winner.status, "published");
		if (automaticRecord?.status === "published") {
			assert.equal(adminOutcome.status, "rejected");
			assert.equal(adminOutcome.reason.statusCode, 409);
			assert.equal(baseRecord.status, "draft");
			assert.deepEqual(baseRecord.rounds, draft.rounds);
			assert.equal(winner.source, "automatic");
		} else {
			assert.equal(adminOutcome.status, "fulfilled");
			assert.equal(baseRecord.source, "manual");
			assert.equal(winner.source, "manual");
		}
		const winnerSnapshots = winner.publishedSnapshot.map((round) => {
			const snapshot = { ...round };
			delete snapshot.roundId;
			delete snapshot.sourceVersion;
			return snapshot;
		});
		assert.deepEqual(dailyOutcome.value.churches, winnerSnapshots);
	} finally {
		dynamoDbDocumentClient.send = originalSend;
		releaseTransactions();
	}
});

test("draft edits are atomic with the automatic-key lock and cannot succeed after fallback publishes", async () => {
	const churches = await seedChurches();
	const rounds = churches.slice(0, 5).map(({ id }) => ({ churchId: id, photoId: null }));
	const draft = await saveDraft(rounds);

	let autoReady;
	let releaseAutomatic;
	const automaticReached = new Promise((resolve) => { autoReady = resolve; });
	const automaticGate = new Promise((resolve) => { releaseAutomatic = resolve; });
	const originalSend = dynamoDbDocumentClient.send;
	dynamoDbDocumentClient.send = async function (command, options) {
		if (command instanceof TransactWriteCommand &&
			command.input.TransactItems.some((item) => item.Put?.Item?.id === `${date}#automatic`)) {
			autoReady();
			await automaticGate;
		}
		return originalSend.call(this, command, options);
	};

	try {
		const fallback = daily(event);
		await automaticReached;
		const changedRounds = [...rounds].reverse();
		const updatedDraft = await saveChallengeDraft({ ...draft, rounds: changedRounds }, draft.version, event);
		assert.equal(updatedDraft.version, draft.version + 1);
		releaseAutomatic();
		const result = await fallback;
		assert.equal(result.challenge.date, date);
		const persistedDraft = await rawChallenge(date);
		assert.deepEqual(persistedDraft.rounds, changedRounds);
		assert.equal(persistedDraft.version, updatedDraft.version);

		await assert.rejects(
			saveChallengeDraft({ ...updatedDraft, rounds }, updatedDraft.version, event),
			{ statusCode: 409 },
		);
		assert.deepEqual((await rawChallenge(date)).rounds, changedRounds);
		assert.equal((await getChallenge(date, event)).source, "automatic");
	} finally {
		dynamoDbDocumentClient.send = originalSend;
		releaseAutomatic();
	}
});

test("automatic publication retries a transient transaction conflict before returning a committed winner", async () => {
	const churches = await seedChurches();
	const rounds = churches.slice(0, 5).map(({ id }) => ({ churchId: id, photoId: null }));
	await saveDraft(rounds);
	const snapshot = await buildSnapshot(rounds);
	const originalSend = dynamoDbDocumentClient.send;
	let automaticAttempts = 0;
	dynamoDbDocumentClient.send = async function (command, options) {
		if (command instanceof TransactWriteCommand &&
			command.input.TransactItems.some((item) => item.Put?.Item?.id === `${date}#automatic`)) {
			automaticAttempts += 1;
			if (automaticAttempts === 1) {
				const conflict = new Error("transaction conflict");
				conflict.name = "TransactionCanceledException";
				conflict.CancellationReasons = [{ Code: "TransactionConflict" }];
				throw conflict;
			}
		}
		return originalSend.call(this, command, options);
	};

	try {
		const winner = await publishAutomaticChallenge(date, rounds, snapshot, event);
		assert.equal(automaticAttempts, 2);
		assert.equal(winner.source, "automatic");
		assert.equal((await rawChallenge(`${date}#automatic`)).status, "published");
	} finally {
		dynamoDbDocumentClient.send = originalSend;
	}
});

test("stale catalog versions cannot be published, and an existing A3 publication remains frozen", async () => {
	const churches = await seedChurches();
	const rounds = churches.slice(0, 5).map(({ id }) => ({ churchId: id, photoId: null }));
	const draft = await saveDraft(rounds);
	const staleSnapshot = await buildSnapshot(rounds);
	const changedChurch = {
		...churches[0],
		clue: "Edited during publication",
		management: { ...churches[0].management, version: 2 },
	};
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: config.dynamodbChurchesTable,
		Item: changedChurch,
	}));

	await assert.rejects(
		publishAutomaticChallenge(date, rounds, staleSnapshot, event),
		{ statusCode: 503 },
	);
	await assert.rejects(
		publishChallenge(draft, draft.version, staleSnapshot, event),
		{ statusCode: 409 },
	);
	assert.equal((await rawChallenge(date)).status, "draft");
	assert.equal(await rawChallenge(`${date}#automatic`), undefined);

	const a3Date = "2026-12-29";
	const oldRecord = {
		id: a3Date,
		status: "published",
		version: 1,
		rounds,
		createdAt: "2026-12-28T00:00:00.000Z",
		updatedAt: "2026-12-28T00:00:00.000Z",
		publishedAt: "2026-12-28T00:00:00.000Z",
		publishedSnapshot: staleSnapshot.map((snapshot, index) => ({
			...snapshot,
			roundId: `round-${index + 1}`,
			sourceVersion: 1,
		})),
	};
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: config.dynamodbChallengesTable,
		Item: oldRecord,
	}));
	const retrieved = await getChallenge(a3Date, event);
	assert.equal(retrieved.source, undefined);
	assert.equal(retrieved.id, a3Date);
	assert.deepEqual((await rawChallenge(a3Date)), oldRecord);
});

test("shortage and storage failures return a Dutch 503 without masking unrelated errors", async () => {
	await seedChurches(4);
	await assert.rejects(daily(event), (error) =>
		error.statusCode === 503 && error.statusMessage.includes("tijdelijk niet beschikbaar"),
	);
	assert.equal(await rawChallenge(`${date}#automatic`), undefined);

	const originalSend = dynamoDbDocumentClient.send;
	try {
		dynamoDbDocumentClient.send = async function (command, options) {
			if (command.input?.TableName === config.dynamodbChallengesTable) {
				const failure = new Error("local DynamoDB unavailable");
				failure.$metadata = { httpStatusCode: 500 };
				throw failure;
			}
			return originalSend.call(this, command, options);
		};
		await assert.rejects(daily(event), (error) =>
			error.statusCode === 503 && error.statusMessage.includes("tijdelijk niet beschikbaar"),
		);

		dynamoDbDocumentClient.send = async function (command, options) {
			if (command.input?.TableName === config.dynamodbChallengesTable) throw new Error("unrelated programming error");
			return originalSend.call(this, command, options);
		};
		await assert.rejects(daily(event), /unrelated programming error/);
	} finally {
		dynamoDbDocumentClient.send = originalSend;
	}
});
