import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { DeleteTableCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { churches } from "../scripts/church-seed-data.mjs";
import { client } from "../scripts/local-dynamodb.mjs";

const suffix = `${Date.now()}-${process.pid}`;
const churchesTable = `test-churches-${suffix}`;
const sessionsTable = `test-sessions-${suffix}`;
const challengesTable = `test-challenges-${suffix}`;
const env = { ...process.env, NUXT_DYNAMODB_CHURCHES_TABLE: churchesTable, NUXT_DYNAMODB_SESSIONS_TABLE: sessionsTable, NUXT_DYNAMODB_CHALLENGES_TABLE: challengesTable, NUXT_PUBLIC_DEV_GAME_RESET_ENABLED: "true" };
const db = DynamoDBDocumentClient.from(client);
let server;
let base;
let output = "";

function runScript(name) {
	execFileSync(process.execPath, ["--env-file-if-exists=.env", `scripts/${name}.mjs`], { env, stdio: "pipe" });
}

async function request(path, { cookie, method = "GET", body } = {}) {
	const response = await fetch(`${base}${path}`, {
		method,
		headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	return { response, data: await response.json() };
}

before(async () => {
	runScript("init-dynamodb");
	runScript("seed-dynamodb");
	runScript("seed-dynamodb");
	const port = await new Promise((resolvePort, reject) => {
		const socket = createServer();
		socket.once("error", reject);
		socket.listen(0, "127.0.0.1", () => {
			const address = socket.address();
			socket.close(() => resolvePort(address.port));
		});
	});
	base = `http://127.0.0.1:${port}`;
	server = spawn(process.execPath, [resolve("node_modules", "nuxt", "bin", "nuxt.mjs"), "dev", "--host", "127.0.0.1", "--port", String(port)], {
		env, stdio: ["ignore", "pipe", "pipe"],
	});
	server.stdout.on("data", (chunk) => { output += chunk; });
	server.stderr.on("data", (chunk) => { output += chunk; });
	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		if (server.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			const response = await fetch(`${base}/api/daily`);
			if (response.ok) return;
		} catch {
			// The development server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	throw new Error(`Nuxt did not become ready: ${output}`);
});

after(async () => {
	if (server && server.exitCode === null) {
		server.kill();
		await new Promise((resolveExit) => server.once("exit", resolveExit));
	}
	for (const tableName of [churchesTable, sessionsTable, challengesTable]) {
		try {
			await client.send(new DeleteTableCommand({ TableName: tableName }));
		} catch (error) {
			if (error.name !== "ResourceNotFoundException") throw error;
		}
	}
	client.destroy();
});

test("seed is idempotent and daily prompts contain no unrevealed answers", async () => {
	const records = await db.send(new ScanCommand({ TableName: churchesTable }));
	assert.equal(records.Count, 5);
	assert.deepEqual(new Set(records.Items.map((item) => item.id)), new Set(churches.map((item) => item.id)));
	const first = await request("/api/daily");
	const second = await request("/api/daily");
	assert.equal(first.response.status, 200);
	assert.deepEqual(first.data, second.data);
	assert.equal(first.data.prompts.length, 5);
	assert.equal(new Set(first.data.churchIds).size, 5);
	for (const prompt of first.data.prompts) {
		assert.deepEqual(Object.keys(prompt).sort(), ["clue", "id", "mediaKey"]);
		assert.match(prompt.mediaKey, /^media\/churches\/[0-9a-f-]{36}\/thumbnail\.webp$/);
		assert.ok(churches.some((church) => church.clue === prompt.clue));
	}
	const payload = JSON.stringify(first.data);
	for (const church of churches) {
		assert.ok(!payload.includes(church.name));
		assert.ok(!payload.includes(church.id));
		assert.ok(!payload.includes(String(church.coordinates.lat)));
		assert.ok(!payload.includes(church.historicalDescription));
	}
});

test("sessions enforce transitions, score on the server, and restore through completion", async () => {
	assert.equal((await request("/api/game")).response.status, 401);
	assert.equal((await request("/api/game", { cookie: "kerkrader_session=invalid" })).response.status, 401);
	const started = await request("/api/game/start", { method: "POST" });
	assert.equal(started.response.status, 200);
	const setCookie = started.response.headers.get("set-cookie");
	assert.match(setCookie, /HttpOnly/i);
	assert.match(setCookie, /SameSite=Strict/i);
	const cookie = setCookie.split(";")[0];
	assert.deepEqual((await request("/api/game/start", { method: "POST", cookie })).data, started.data);
	let view = await request("/api/game", { cookie });
	assert.deepEqual(view.data.session, started.data);
	const initialPayload = JSON.stringify(view.data);
	for (const church of churches) {
		assert.ok(!initialPayload.includes(church.name));
		assert.ok(!initialPayload.includes(String(church.coordinates.lat)));
		assert.ok(!initialPayload.includes(church.historicalDescription));
	}
	assert.equal((await request("/api/game/result", { cookie })).response.status, 409);
	assert.equal((await request("/api/game/next", { cookie, method: "POST", body: { roundIndex: 0 } })).response.status, 409);
	for (const coordinates of [{ lat: 91, lng: 0 }, { lat: 0, lng: -181 }, { lat: null, lng: 0 }, { lat: "52", lng: 5 }]) {
		assert.equal((await request("/api/game/guess", { cookie, method: "POST", body: { roundIndex: 0, coordinates } })).response.status, 400);
	}
	const scores = [];
	for (let index = 0; index < 5; index++) {
		view = await request("/api/game", { cookie });
		assert.equal(view.data.session.roundIndex, index);
		const church = churches.find((item) => item.clue === view.data.prompt.clue);
		assert.ok(church);
		const coordinates = index === 0 ? church.coordinates : { lat: church.coordinates.lat + 0.1, lng: church.coordinates.lng };
		const options = { cookie, method: "POST", body: { roundIndex: index, coordinates } };
		let submitted;
		if (index === 0) {
			const simultaneous = await Promise.all([request("/api/game/guess", options), request("/api/game/guess", options)]);
			assert.deepEqual(simultaneous.map((item) => item.response.status).sort(), [200, 409]);
			submitted = simultaneous.find((item) => item.response.status === 200);
		} else {
			submitted = await request("/api/game/guess", options);
		}
		assert.equal(submitted.response.status, 200);
		const round = submitted.data.rounds[index];
		assert.equal(round.result.churchName, church.name);
		assert.deepEqual(round.result.correctCoordinates, church.coordinates);
		scores.push(round.result.score);
		assert.equal((await request("/api/game/guess", options)).response.status, 409);
		assert.deepEqual((await request("/api/game", { cookie })).data.session, submitted.data);
		const nextOptions = { cookie, method: "POST", body: { roundIndex: index } };
		let next;
		if (index === 0) {
			const simultaneous = await Promise.all([request("/api/game/next", nextOptions), request("/api/game/next", nextOptions)]);
			assert.deepEqual(simultaneous.map((item) => item.response.status).sort(), [200, 409]);
			next = simultaneous.find((item) => item.response.status === 200);
		} else {
			next = await request("/api/game/next", nextOptions);
		}
		assert.equal(next.response.status, 200);
		assert.equal((await request("/api/game/next", { cookie, method: "POST", body: { roundIndex: index } })).response.status, 409);
	}
	assert.equal(scores[0], 1000);
	assert.ok(scores.slice(1).every((score) => score < 1000));
	const final = await request("/api/game/result", { cookie });
	assert.equal(final.response.status, 200);
	assert.equal(final.data.maxScore, 5000);
	assert.equal(final.data.totalScore, scores.reduce((sum, score) => sum + score, 0));
	const restored = await request("/api/game", { cookie });
	assert.equal(restored.data.session.state, "completed");
	assert.equal(restored.data.session.totalScore, final.data.totalScore);
	assert.equal((await request("/api/game/start", { cookie, method: "POST" })).data.state, "completed");
	const reset = await request("/api/game/reset", { cookie, method: "POST" });
	assert.equal(reset.response.status, 200);
	assert.match(reset.response.headers.get("set-cookie"), /kerkrader_session=;.*Max-Age=0/i);
	const restarted = await request("/api/game/start", { method: "POST" });
	assert.equal(restarted.data.state, "guessing");
	assert.equal(restarted.data.roundIndex, 0);
	assert.equal(restarted.data.totalScore, 0);
	assert.notEqual(restarted.response.headers.get("set-cookie").split(";")[0], cookie);
	assert.equal((await db.send(new ScanCommand({ TableName: churchesTable }))).Count, 5);
});

test("expired and nonexistent sessions are rejected and can be restarted", async () => {
	const started = await request("/api/game/start", { method: "POST" });
	const cookie = started.response.headers.get("set-cookie").split(";")[0];
	const id = cookie.split("=")[1];
	await db.send(new UpdateCommand({ TableName: sessionsTable, Key: { id }, UpdateExpression: "SET expiresAt = :past", ExpressionAttributeValues: { ":past": 1 } }));
	assert.equal((await request("/api/game", { cookie })).response.status, 410);
	assert.equal((await request("/api/game", { cookie: `kerkrader_session=${"a".repeat(64)}` })).response.status, 410);
	const restarted = await request("/api/game/start", { cookie, method: "POST" });
	assert.equal(restarted.response.status, 200);
	assert.equal(restarted.data.state, "guessing");
});

test("active game rounds retain their church snapshot after catalog edits and archival", async () => {
	const started = await request("/api/game/start", { method: "POST" });
	const cookie = started.response.headers.get("set-cookie").split(";")[0];
	const gameId = cookie.split("=")[1];
	const storedGame = await db.send(new ScanCommand({ TableName: sessionsTable }));
	const sessionGame = storedGame.Items.find((item) => item.id === gameId);
	assert.ok(sessionGame?.churchSnapshot?.length);
	assert.deepEqual(Object.keys(sessionGame.churchSnapshot[0]).sort(), [
		"clue",
		"coordinates",
		"historicalDescription",
		"id",
		"location",
		"mediaKey",
		"name",
	]);
	assert.equal("management" in sessionGame.churchSnapshot[0], false);
	const church = churches.find((item) => item.id === sessionGame.churchIds[0]);
	assert.ok(church);

	try {
		await db.send(new UpdateCommand({
			TableName: sessionsTable,
			Key: { id: gameId },
			UpdateExpression: "REMOVE churchSnapshot",
		}));
		const migrated = await request("/api/game", { cookie });
		assert.equal(migrated.data.prompt.clue, church.clue);

		await db.send(new UpdateCommand({
			TableName: churchesTable,
			Key: { id: church.id },
			UpdateExpression: "SET #name = :name, #location = :location, coordinates = :coordinates, clue = :clue, historicalDescription = :description, enabled = :enabled",
			ExpressionAttributeNames: { "#name": "name", "#location": "location" },
			ExpressionAttributeValues: {
				":name": "Edited church",
				":location": "Edited place",
				":coordinates": { lat: 0, lng: 0 },
				":clue": "Edited clue",
				":description": "Edited history",
				":enabled": false,
			},
		}));

		const active = await request("/api/game", { cookie });
		assert.equal(active.data.prompt.clue, church.clue);
		assert.equal(active.data.prompt.mediaKey, church.mediaKey);
		const revealed = await request("/api/game/guess", {
			cookie,
			method: "POST",
			body: { roundIndex: 0, coordinates: church.coordinates },
		});

		assert.equal(revealed.response.status, 200);
		assert.equal(revealed.data.rounds[0].result.churchName, church.name);
		assert.equal(revealed.data.rounds[0].result.location, church.location);
		assert.deepEqual(revealed.data.rounds[0].result.correctCoordinates, church.coordinates);
		assert.equal(revealed.data.rounds[0].result.historicalDescription, church.historicalDescription);
	} finally {
		await db.send(new UpdateCommand({
			TableName: churchesTable,
			Key: { id: church.id },
			UpdateExpression: "SET #name = :name, #location = :location, coordinates = :coordinates, clue = :clue, historicalDescription = :description, enabled = :enabled",
			ExpressionAttributeNames: { "#name": "name", "#location": "location" },
			ExpressionAttributeValues: {
				":name": church.name,
				":location": church.location,
				":coordinates": church.coordinates,
				":clue": church.clue,
				":description": church.historicalDescription,
				":enabled": church.enabled,
			},
		}));
	}
});

test("published challenge snapshots are shared publicly and remain authoritative for new sessions", async () => {
	const date = new Intl.DateTimeFormat("sv-SE", {
		timeZone: "Europe/Amsterdam",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date());
	const snapshot = churches.map((church, index) => ({
		...church,
		roundId: `round-${index + 1}`,
		...(index === 0 ? { mediaKey: churches[1].mediaKey } : {}),
	}));
	await db.send(new PutCommand({
		TableName: challengesTable,
		Item: {
			id: date,
			status: "published",
			version: 2,
			rounds: churches.map((church) => ({ churchId: church.id, photoId: null })),
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
			publishedAt: new Date().toISOString(),
			publishedSnapshot: snapshot,
		},
	}));
	const original = churches[0];
	try {
		const first = await request("/api/daily");
		const second = await request("/api/daily");
		assert.equal(first.response.status, 200);
		assert.deepEqual(first.data, second.data);
		assert.deepEqual(first.data.churchIds, churches.map((_, index) => `round-${index + 1}`));
		assert.deepEqual(first.data.prompts.map((prompt) => prompt.clue), snapshot.map((church) => church.clue));
		assert.equal(first.data.prompts[0].mediaKey, churches[1].mediaKey);
		const publicPayload = JSON.stringify(first.data);
		for (const church of churches) {
			assert.ok(!publicPayload.includes(church.id));
			assert.ok(!publicPayload.includes(church.name));
			assert.ok(!publicPayload.includes(String(church.coordinates.lat)));
			assert.ok(!publicPayload.includes(church.historicalDescription));
		}

		const started = await request("/api/game/start", { method: "POST" });
		const cookie = started.response.headers.get("set-cookie").split(";")[0];
		const gameId = cookie.split("=")[1];
		const game = (await db.send(new ScanCommand({ TableName: sessionsTable }))).Items.find((item) => item.id === gameId);
		assert.equal(game.churchSnapshot[0].mediaKey, churches[1].mediaKey);
		const prompt = await request("/api/game", { cookie });
		assert.equal(prompt.data.prompt.clue, original.clue);
		assert.equal(prompt.data.prompt.mediaKey, churches[1].mediaKey);

		await db.send(new UpdateCommand({
			TableName: churchesTable,
			Key: { id: original.id },
			UpdateExpression: "SET #name = :name, #location = :location, coordinates = :coordinates, clue = :clue, historicalDescription = :description, enabled = :enabled",
			ExpressionAttributeNames: { "#name": "name", "#location": "location" },
			ExpressionAttributeValues: {
				":name": "Edited after publication",
				":location": "Changed place",
				":coordinates": { lat: 0, lng: 0 },
				":clue": "Changed clue",
				":description": "Changed description",
				":enabled": false,
			},
		}));
		assert.deepEqual((await request("/api/daily")).data.prompts, first.data.prompts);
		assert.equal((await request("/api/game", { cookie })).data.prompt.clue, original.clue);
		const reveal = await request("/api/game/guess", {
			cookie,
			method: "POST",
			body: { roundIndex: 0, coordinates: original.coordinates },
		});
		assert.equal(reveal.response.status, 200);
		assert.equal(reveal.data.rounds[0].result.churchName, original.name);
		assert.deepEqual(reveal.data.rounds[0].result.correctCoordinates, original.coordinates);
	} finally {
		await db.send(new PutCommand({ TableName: churchesTable, Item: original }));
	}
});
