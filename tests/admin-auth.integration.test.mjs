import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomFillSync } from "node:crypto";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import {
	CreateTableCommand,
	DeleteTableCommand,
	DynamoDBClient,
	waitUntilTableExists,
} from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
	CreateBucketCommand,
	DeleteBucketCommand,
	DeleteObjectCommand,
	GetObjectCommand,
	ListObjectsV2Command,
	PutBucketPolicyCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import { churches } from "../scripts/church-seed-data.mjs";
import { startMockOidcProvider } from "./helpers/mock-oidc-provider.mjs";

const dynamodbEndpoint =
	process.env.NUXT_DYNAMODB_ENDPOINT || process.env.DYNAMODB_ENDPOINT || "http://127.0.0.1:8000";
const dynamodbURL = new URL(dynamodbEndpoint);
if (dynamodbURL.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(dynamodbURL.hostname)) {
	throw new Error("Admin integration tests only accept a loopback DynamoDB Local endpoint.");
}
const churchesTable = `test-admin-churches-${Date.now()}-${process.pid}`;
const challengesTable = `test-admin-challenges-${Date.now()}-${process.pid}`;
const sessionsTable = `test-admin-sessions-${Date.now()}-${process.pid}`;
const mediaEndpoint =
	process.env.NUXT_MEDIA_ENDPOINT || process.env.MINIO_ENDPOINT || "http://127.0.0.1:9000";
const mediaURL = new URL(mediaEndpoint);
if (mediaURL.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(mediaURL.hostname)) {
	throw new Error("Admin integration tests only accept a loopback MinIO endpoint.");
}
const mediaBucket = `test-church-media-${Date.now()}-${process.pid}`;
const s3 = new S3Client({
	endpoint: mediaEndpoint,
	forcePathStyle: true,
	region: process.env.NUXT_AWS_REGION || "eu-west-1",
	credentials: {
		accessKeyId: process.env.NUXT_MEDIA_ACCESS_KEY || process.env.MINIO_ROOT_USER || "kerkrader_local",
		secretAccessKey: process.env.NUXT_MEDIA_SECRET_KEY || process.env.MINIO_ROOT_PASSWORD || "kerkrader_local_dev_only",
	},
});
const dynamodb = new DynamoDBClient({
	endpoint: dynamodbEndpoint,
	region: process.env.NUXT_AWS_REGION || "eu-west-1",
	credentials: { accessKeyId: "local", secretAccessKey: "local" },
});
const dynamodbDocument = DynamoDBDocumentClient.from(dynamodb);
const env = {
	...process.env,
	NUXT_APP_SECRET: "a".repeat(64),
	NUXT_ADMIN_EMAILS: "admin@example.test",
	NUXT_OAUTH_GOOGLE_CLIENT_ID: "admin-test-client",
	NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "test-client-secret",
	NUXT_DYNAMODB_ENDPOINT: dynamodbEndpoint,
	NUXT_DYNAMODB_USE_LOCAL: "true",
	NUXT_DYNAMODB_CHURCHES_TABLE: churchesTable,
	NUXT_DYNAMODB_CHALLENGES_TABLE: challengesTable,
	NUXT_DYNAMODB_SESSIONS_TABLE: sessionsTable,
	NUXT_MEDIA_BUCKET: mediaBucket,
	NUXT_MEDIA_ENDPOINT: mediaEndpoint,
	NUXT_MEDIA_USE_LOCAL: "true",
	NUXT_MEDIA_ACCESS_KEY: process.env.NUXT_MEDIA_ACCESS_KEY || process.env.MINIO_ROOT_USER || "kerkrader_local",
	NUXT_MEDIA_SECRET_KEY: process.env.NUXT_MEDIA_SECRET_KEY || process.env.MINIO_ROOT_PASSWORD || "kerkrader_local_dev_only",
};
let server;
let baseURL;
let output = "";
let provider;

async function freePort() {
	return new Promise((resolvePort, reject) => {
		const socket = createServer();
		socket.once("error", reject);
		socket.listen(0, "127.0.0.1", () => {
			const address = socket.address();
			socket.close(() => resolvePort(address.port));
		});
	});
}

function startNuxt(port, serverEnv = env) {
	const child = spawn(
		process.execPath,
		[
			"--import",
			resolve("tests/helpers/mock-google-fetch.mjs"),
			resolve("node_modules", "nuxt", "bin", "nuxt.mjs"),
			"dev",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{ env: serverEnv, stdio: ["ignore", "pipe", "pipe", "ipc"] },
	);
	child.stdout.on("data", (chunk) => { output += chunk; });
	child.stderr.on("data", (chunk) => { output += chunk; });
	return child;
}

async function stopNuxt(child) {
	if (child && child.exitCode === null) {
		child.kill();
		await new Promise((resolveExit) => child.once("exit", resolveExit));
	}
}

async function waitForNuxt(child, url) {
	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			const response = await fetch(`${url}/api/admin/session`);
			if (response.status === 401) return;
		} catch {
			// The development server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	throw new Error(`Nuxt did not become ready: ${output}`);
}

before(async () => {
	await s3.send(new CreateBucketCommand({ Bucket: mediaBucket }));
	await s3.send(new PutBucketPolicyCommand({
		Bucket: mediaBucket,
		Policy: JSON.stringify({
			Version: "2012-10-17",
			Statement: [{
				Effect: "Allow",
				Principal: "*",
				Action: ["s3:GetObject"],
				Resource: [`arn:aws:s3:::${mediaBucket}/*`],
			}],
		}),
	}));
	await dynamodb.send(new CreateTableCommand({
		TableName: churchesTable,
		AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
		KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
		BillingMode: "PAY_PER_REQUEST",
	}));
	await dynamodb.send(new CreateTableCommand({
		TableName: challengesTable,
		AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
		KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
		BillingMode: "PAY_PER_REQUEST",
	}));
	await dynamodb.send(new CreateTableCommand({
		TableName: sessionsTable,
		AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
		KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
		BillingMode: "PAY_PER_REQUEST",
	}));
	await waitUntilTableExists({ client: dynamodb, maxWaitTime: 30 }, { TableName: challengesTable });
	await waitUntilTableExists({ client: dynamodb, maxWaitTime: 30 }, { TableName: churchesTable });
	await waitUntilTableExists({ client: dynamodb, maxWaitTime: 30 }, { TableName: sessionsTable });
	provider = await startMockOidcProvider({ google: true });
	const port = await freePort();
	baseURL = `http://localhost:${port}`;
	env.NUXT_APP_URL = baseURL;
	env.MOCK_GOOGLE_ORIGIN = provider.issuer;
	server = startNuxt(port);
	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		if (server.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			const response = await fetch(`${baseURL}/api/admin/session`, {
				headers: { cookie: "kerkrader_session=anonymous-game-cookie" },
			});
			if (response.status === 401) return;
		} catch {
			// The development server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	throw new Error(`Nuxt did not become ready: ${output}`);
});

after(async () => {
	await stopNuxt(server);
	await provider?.close();
	try {
		await dynamodb.send(new DeleteTableCommand({ TableName: churchesTable }));
		await dynamodb.send(new DeleteTableCommand({ TableName: challengesTable }));
		await dynamodb.send(new DeleteTableCommand({ TableName: sessionsTable }));
	} finally {
		dynamodb.destroy();
	}
	try {
		const objects = await s3.send(new ListObjectsV2Command({ Bucket: mediaBucket }));
		if (objects.Contents?.length) {
			await Promise.all(objects.Contents.flatMap((object) =>
				object.Key ? [s3.send(new DeleteObjectCommand({ Bucket: mediaBucket, Key: object.Key }))] : [],
			));
		}
		await s3.send(new DeleteBucketCommand({ Bucket: mediaBucket }));
	} catch {
		// The isolated test bucket may not have been created if setup failed.
	} finally {
		s3.destroy();
	}
});

test("static admin routes render a public shell without private session data", async () => {
	for (const path of ["/admin", "/admin/inloggen"]) {
		const response = await fetch(`${baseURL}${path}`);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("content-type") ?? "", /text\/html/);
		const html = await response.text();
		assert.match(html, /beheer/i);
		assert.ok(!html.includes("admin@example.test"));
		assert.ok(!html.includes("csrfToken"));
	}
});

test("admin APIs deny anonymous and game-cookie-only requests without caching", async () => {
	for (const path of [
		"/api/admin/session",
		"/api/admin/churches",
		"/api/admin/churches/opaque-id",
		"/api/admin/dashboard",
		"/api/admin/challenges?month=2026-12",
		"/api/admin/challenges/2026-12-27",
	]) {
		const response = await fetch(`${baseURL}${path}`, {
			headers: { cookie: "kerkrader_session=anonymous-game-cookie" },
		});
		assert.equal(response.status, 401);
		assert.match(response.headers.get("cache-control") ?? "", /no-store/);
	}
	assert.equal(
		(await fetch(`${baseURL}/api/auth/logout`, { method: "POST" })).status,
		401,
	);
	assert.equal((await fetch(`${baseURL}/api/admin/churches/opaque-id/photos`, {
		method: "POST",
		headers: { "content-type": "image/png" },
		body: "untrusted",
	})).status, 401);
	const tampered = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: "kerkrader_admin=tampered" },
	});
	assert.equal(tampered.status, 401);
});

test("callback without a matching short-lived state fails closed", async () => {
	const response = await fetch(
		`${baseURL}/api/auth/callback?code=untrusted&state=untrusted`,
		{ redirect: "manual", headers: { cookie: "kerkrader_session=anonymous-game-cookie" } },
	);
	assert.equal(response.status, 302);
	assert.equal(response.headers.get("location"), "/admin/inloggen?status=expired");
	assert.match(response.headers.get("cache-control") ?? "", /no-store/);
	const cookie = response.headers.get("set-cookie") ?? "";
	assert.ok(!cookie.includes("kerkrader_session="));
});

test("Google OIDC login, allowlist revocation, CSRF and logout use the admin session only", async () => {
	const login = await fetch(`${baseURL}/api/auth/google`, { redirect: "manual" });
	assert.equal(login.status, 302);
	assert.match(login.headers.get("cache-control") ?? "", /no-store/);
	const authorization = new URL(login.headers.get("location"));
	assert.equal(authorization.origin, "https://accounts.google.com");
	assert.equal(authorization.searchParams.get("scope"), "openid email profile");
	assert.equal(authorization.searchParams.get("redirect_uri"), `${baseURL}/api/auth/callback`);
	assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
	const startCookie = login.headers.get("set-cookie")?.split(";")[0];
	assert.ok(startCookie?.startsWith("kerkrader_admin="));
	assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/i);
	assert.match(login.headers.get("set-cookie") ?? "", /SameSite=Lax/i);

	await provider.configure({
		issuer: "https://accounts.google.com",
		nonce: authorization.searchParams.get("nonce"),
		codeChallenge: authorization.searchParams.get("code_challenge"),
	});
	const callback = await fetch(
		`${baseURL}/api/auth/callback?code=mock-code&state=${authorization.searchParams.get("state")}`,
		{ redirect: "manual", headers: { cookie: startCookie } },
	);
	assert.equal(callback.status, 302);
	assert.equal(callback.headers.get("location"), "/admin");
	const adminCookie = callback.headers.get("set-cookie")?.split(";")[0];
	assert.ok(adminCookie?.startsWith("kerkrader_admin="));

	const sessionResponse = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(sessionResponse.status, 200);
	assert.match(sessionResponse.headers.get("cache-control") ?? "", /no-store/);
	const session = await sessionResponse.json();
	assert.deepEqual(session.identity, {
		email: "admin@example.test",
		name: "Mock Admin",
	});
	assert.ok(session.csrfToken);
	assert.ok(session.expiresAt > Date.now());
	assert.ok(!JSON.stringify(session).includes("test-access-token"));

	const emptyDashboardResponse = await fetch(`${baseURL}/api/admin/dashboard`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(emptyDashboardResponse.status, 200);
	assert.match(emptyDashboardResponse.headers.get("cache-control") ?? "", /no-store/);
	const emptyDashboard = await emptyDashboardResponse.json();
	assert.deepEqual(emptyDashboard.catalog, { total: 0, available: 0, eligible: 0, draft: 0, archived: 0 });
	assert.equal(emptyDashboard.consecutivePublishedDays, 0);
	assert.equal(emptyDashboard.days.length, 30);
	assert.ok(emptyDashboard.days.every((day) => day.status === "missing"));

	const futureDates = Array.from({ length: 42 }, (_, index) => {
		const date = new Date(`${emptyDashboard.today}T00:00:00.000Z`);
		date.setUTCDate(date.getUTCDate() + index);
		return date.toISOString().slice(0, 10);
	});
	await Promise.all(futureDates.map((id) => dynamodbDocument.send(new PutCommand({
		TableName: challengesTable,
		Item: { id, status: "published", privateMarker: "dashboard-private-marker" },
	}))));
	try {
		const response = await fetch(`${baseURL}/api/admin/dashboard`, { headers: { cookie: adminCookie } });
		assert.equal(response.status, 200);
		const body = await response.text();
		assert.equal(JSON.parse(body).consecutivePublishedDays, 42);
		assert.ok(!body.includes("dashboard-private-marker"));
	} finally {
		await Promise.all(futureDates.map((id) => dynamodbDocument.send(new DeleteCommand({
			TableName: challengesTable,
			Key: { id },
		}))));
	}

	const catalogURL = `${baseURL}/api/admin/churches`;
	const draft = {
		name: "Integration Church",
		place: "Testplaats",
		country: "Nederland",
		address: "",
		coordinates: { lat: 52, lng: 5 },
		clue: "Een integratieclue.",
		historicalDescription: "Een integratiebeschrijving.",
		difficulty: 2,
		tags: ["integration"],
		status: "draft",
	};
	if (process.env.ADMIN_BROWSER_E2E === "true") {
		const { chromium } = await import("@playwright/test");
		const browser = await chromium.launch({
			headless: true,
			...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
				? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
				: {}),
		});
		let browserChurchId;
		const browserPhotos = [];
		try {
			const browserChurchResponse = await fetch(catalogURL, {
				method: "POST",
				headers: {
					cookie: adminCookie,
					origin: baseURL,
					"x-csrf-token": session.csrfToken,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					...draft,
					research: {
						verificationStatus: "verified",
						osm: null,
						wikidataQid: { value: "Q123", verificationStatus: "verified", provenance: [{
							sourceId: "source-1", retrievedAt: "2026-12-28T06:33:45Z", verifiedAt: "2026-12-28T06:33:45Z", note: null,
						}] },
						rijksmonumentId: null,
						sources: [{
							id: "source-1", kind: "other", url: "https://example.test/",
							title: null, attribution: null, license: null, retrievedAt: "2026-12-28T06:33:45Z",
						}],
						retrievedAt: "2026-12-28T06:33:45Z",
						verifiedAt: "2026-12-28T06:33:45Z",
						fieldProvenance: { name: [{
							sourceId: "source-1", retrievedAt: "2026-12-28T06:33:45Z", verifiedAt: "2026-12-28T06:33:45Z", note: null,
						}] },
					},
				}),
			});
			assert.equal(browserChurchResponse.status, 201);
			browserChurchId = (await browserChurchResponse.json()).id;
			const context = await browser.newContext();
			await context.addCookies([{
				name: adminCookie.slice(0, adminCookie.indexOf("=")),
				value: adminCookie.slice(adminCookie.indexOf("=") + 1),
				url: baseURL,
			}]);
			const page = await context.newPage();
			await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
			const detailPattern = `**/api/admin/churches/${browserChurchId}`;
			await page.route(detailPattern, async (route) => {
				const response = await route.fetch();
				const body = await response.json();
				await route.fulfill({ response, json: { ...body, duplicateFlags: [], duplicateScanStatus: "unavailable" } });
			}, { times: 1 });
			await page.goto(`${baseURL}/admin/kerken/${browserChurchId}`);
			await page.getByLabel("Naam", { exact: true }).waitFor();
			const unavailableWarning = page.getByRole("alert").filter({ hasText: "Controle op duplicaten kon niet worden uitgevoerd." });
			await unavailableWarning.waitFor();
			assert.doesNotMatch(await unavailableWarning.innerText(), /opgeslagen/i);
			await page.reload();
			await page.getByLabel("Naam", { exact: true }).waitFor();

			const osmType = page.getByLabel("OSM elementtype");
			await osmType.selectOption("way");
			assert.equal(await osmType.inputValue(), "way");
			await osmType.selectOption("relation");
			await page.getByLabel("Genormaliseerd OSM element-ID").fill("456");
			assert.equal(await osmType.inputValue(), "relation");
			await page.getByLabel("Wikidata QID").fill("Q123");
			assert.equal(await page.getByLabel("Wikidata verificatiestatus").inputValue(), "verified");
			await page.getByLabel("Wikidata QID").fill("Q456");
			assert.equal(await page.getByLabel("Wikidata verificatiestatus").inputValue(), "unverified");
			await page.getByLabel("Bron-ID").fill("new-source");
			await page.getByLabel("Bron-ID").blur();
			const researchSave = page.waitForResponse((response) =>
				response.request().method() === "PUT" && response.url().endsWith(`/churches/${browserChurchId}`));
			await page.getByRole("button", { name: "Opslaan", exact: true }).click();
			const researchResponse = await researchSave;
			assert.equal(researchResponse.status(), 200);
			const research = (await researchResponse.json()).research;
			assert.deepEqual(research.osm.value, { elementType: "relation", elementId: "456" });
			assert.equal(research.wikidataQid.verificationStatus, "unverified");
			assert.equal(research.wikidataQid.provenance[0].sourceId, "new-source");
			assert.equal(research.wikidataQid.provenance[0].verifiedAt, null);
			assert.equal(research.fieldProvenance.name[0].sourceId, "new-source");
			page.once("dialog", (dialog) => dialog.dismiss());
			await page.getByRole("button", { name: "Bron verwijderen" }).click();
			assert.equal(await page.getByLabel("Bron-ID").inputValue(), "new-source");
			page.once("dialog", (dialog) => dialog.accept());
			await page.getByRole("button", { name: "Bron verwijderen" }).click();
			const removalSave = page.waitForResponse((response) =>
				response.request().method() === "PUT" && response.url().endsWith(`/churches/${browserChurchId}`));
			await page.getByRole("button", { name: "Opslaan", exact: true }).click();
			const removalResponse = await removalSave;
			assert.equal(removalResponse.status(), 200);
			const afterRemoval = (await removalResponse.json()).research;
			assert.deepEqual(afterRemoval.sources, []);
			assert.deepEqual(afterRemoval.wikidataQid.provenance, []);
			assert.deepEqual(afterRemoval.fieldProvenance.name, []);

			const pixels = randomFillSync(Buffer.alloc(3000 * 2000 * 3));
			const largePhoto = await sharp(pixels, { raw: { width: 3000, height: 2000, channels: 3 } })
				.jpeg({ quality: 100 })
				.withMetadata({ orientation: 6, exif: { IFD0: { Artist: "Private camera identifier" } } })
				.toBuffer();
			assert.ok(largePhoto.length > 3 * 1024 * 1024);
			await page.locator('input[type="file"]').setInputFiles({
				name: "large.jpg",
				mimeType: "image/jpeg",
				buffer: largePhoto,
			});
			const photo = page.locator(".photo-preview-grid fieldset").first();
			for (const [label, value] of Object.entries({
				Bron: "Test source",
				Maker: "Test creator",
				"Licentie of toestemming": "Permission",
				Naamsvermelding: "Test attribution",
				"Toegankelijke fotobeschrijving": "Test photo",
			})) {
				await photo.getByLabel(label, { exact: true }).fill(value);
			}
			await page.evaluate(() => {
				const original = HTMLCanvasElement.prototype.toBlob;
				window.photoQualities = [];
				HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
					window.photoQualities.push(quality);
					if (window.photoQualities.length <= 7) {
						callback(new Blob([new Uint8Array(3 * 1024 * 1024)], { type: "image/webp" }));
						return;
					}
					original.call(this, callback, type, quality);
				};
			});
			const uploadRequest = page.waitForRequest((request) =>
				request.method() === "POST" && request.url().includes(`/churches/${browserChurchId}/photos`));
			const uploadResponse = page.waitForResponse((response) =>
				response.request().method() === "POST" && response.url().includes(`/churches/${browserChurchId}/photos`));
			await page.getByRole("button", { name: /Upload 1 foto/ }).click();
			const sent = await uploadRequest;
			assert.equal(sent.headers()["content-type"], "image/webp");
			assert.ok(sent.postDataBuffer().length < 3 * 1024 * 1024);
			const browserUpload = await uploadResponse;
			assert.equal(browserUpload.status(), 200);
			const uploaded = await browserUpload.json();
			browserPhotos.push(uploaded.photos[0]);
			const qualities = await page.evaluate(() => window.photoQualities);
			assert.ok(qualities.length >= 8 && qualities[1] < qualities[0]);
			await page.getByRole("list", { name: "Opgeslagen foto's" }).getByText("Test photo").waitFor();
			const stored = await s3.send(new GetObjectCommand({
				Bucket: mediaBucket,
				Key: uploaded.photos[0].originalKey,
			}));
			const metadata = await sharp(Buffer.from(await stored.Body.transformToByteArray())).metadata();
			assert.equal(metadata.format, "webp");
			assert.equal(metadata.width, 1365);
			assert.equal(metadata.height, 2048);
			assert.equal(metadata.exif, undefined);
			await page.locator('input[type="file"]').setInputFiles({
				name: "broken.png",
				mimeType: "image/png",
				buffer: Buffer.from("not an image"),
			});
			const invalidPhoto = page.locator(".photo-preview-grid fieldset").first();
			for (const label of ["Bron", "Maker", "Licentie of toestemming", "Naamsvermelding", "Toegankelijke fotobeschrijving"]) {
				await invalidPhoto.getByLabel(label, { exact: true }).fill("Test");
			}
			await page.getByRole("button", { name: /Upload 1 foto/ }).click();
			await page.getByRole("alert").getByText("De foto kon niet worden verwerkt.", { exact: false }).waitFor();
			const smallPng = await sharp({
				create: { width: 48, height: 24, channels: 3, background: "#657d91" },
			}).png().toBuffer();
			await page.locator('input[type="file"]').setInputFiles({
				name: "small.png",
				mimeType: "image/png",
				buffer: smallPng,
			});
			const smallPhoto = page.locator(".photo-preview-grid fieldset").first();
			for (const label of ["Bron", "Maker", "Licentie of toestemming", "Naamsvermelding", "Toegankelijke fotobeschrijving"]) {
				await smallPhoto.getByLabel(label, { exact: true }).fill("Test");
			}
			const smallUploadResponse = page.waitForResponse((response) =>
				response.request().method() === "POST" && response.url().includes(`/churches/${browserChurchId}/photos`));
			await page.getByRole("button", { name: /Upload 1 foto/ }).click();
			const smallUpload = await smallUploadResponse;
			assert.equal(smallUpload.status(), 200);
			const smallUploaded = await smallUpload.json();
			const smallStoredPhoto = smallUploaded.photos[1];
			browserPhotos.push(smallStoredPhoto);
			const smallStored = await s3.send(new GetObjectCommand({ Bucket: mediaBucket, Key: smallStoredPhoto.originalKey }));
			const smallMetadata = await sharp(Buffer.from(await smallStored.Body.transformToByteArray())).metadata();
			assert.equal(smallMetadata.width, 48);
			assert.equal(smallMetadata.height, 24);
			await context.close();
		} finally {
			await browser.close();
			await Promise.all(browserPhotos.flatMap((photo) => [photo.originalKey, photo.thumbnailKey].map((Key) =>
				s3.send(new DeleteObjectCommand({ Bucket: mediaBucket, Key })))));
			if (browserChurchId) {
				await dynamodbDocument.send(new DeleteCommand({ TableName: churchesTable, Key: { id: browserChurchId } }));
			}
		}
	}
	const missingCsrf = await fetch(catalogURL, {
		method: "POST",
		headers: { cookie: adminCookie, origin: baseURL, "content-type": "application/json" },
		body: JSON.stringify(draft),
	});
	assert.equal(missingCsrf.status, 403);
	const createdResponse = await fetch(catalogURL, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify(draft),
	});
	assert.equal(createdResponse.status, 201, output);
	const created = await createdResponse.json();
	assert.match(created.id, /^[0-9a-f-]{36}$/);
	assert.equal(created.enabled, false);
	assert.equal(created.status, "draft");

	const legacyChurches = [
		{
			id: "legacy-available",
			name: "Legacy Available",
			location: "Testplaats, Nederland",
			coordinates: { lat: 52, lng: 5 },
			clue: "Legacy clue.",
			historicalDescription: "Legacy description.",
			mediaKey: "media/churches/legacy-available/thumbnail.webp",
			enabled: true,
		},
		{
			id: "legacy-archived",
			name: "Legacy Archived",
			location: "Otherplaats, Nederland",
			coordinates: { lat: 53, lng: 6 },
			clue: "Legacy clue.",
			historicalDescription: "Legacy description.",
			mediaKey: "media/churches/legacy-archived/thumbnail.webp",
			enabled: false,
		},
	];
	await Promise.all(legacyChurches.map((church) => dynamodbDocument.send(new PutCommand({
		TableName: churchesTable,
		Item: church,
	}))));

	const allStatuses = await fetch(`${catalogURL}?status=`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(allStatuses.status, 200);
	const allStatusList = await allStatuses.json();
	assert.equal(allStatusList.total, 3);
	assert.deepEqual(new Set(allStatusList.items.map((church) => church.status)),
		new Set(["draft", "available", "archived"]));
	assert.equal(allStatusList.items.find((church) => church.id === "legacy-available")?.legacy, true);
	assert.equal(allStatusList.items.find((church) => church.id === "legacy-archived")?.legacy, true);
	const clearedFilters = await fetch(catalogURL, { headers: { cookie: adminCookie } });
	assert.equal(clearedFilters.status, 200);
	assert.equal((await clearedFilters.json()).total, 3);
	for (const [status, id] of [
		["draft", created.id],
		["available", "legacy-available"],
		["archived", "legacy-archived"],
	]) {
		const statusResponse = await fetch(`${catalogURL}?status=${status}`, {
			headers: { cookie: adminCookie },
		});
		assert.equal(statusResponse.status, 200);
		const statusList = await statusResponse.json();
		assert.equal(statusList.total, 1);
		assert.equal(statusList.items[0].id, id);
	}

	const filtered = await fetch(`${catalogURL}?search=Integration+Church&status=draft`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(filtered.status, 200);
	const list = await filtered.json();
	assert.equal(list.total, 1);
	assert.equal(list.items[0].id, created.id);

	const churchURL = `${catalogURL}/${created.id}`;
	const read = await fetch(churchURL, { headers: { cookie: adminCookie } });
	assert.equal(read.status, 200);
	assert.equal((await read.json()).name, draft.name);
	const updatePayload = { ...draft, name: "Updated Integration Church", version: created.version };
	const updatedResponse = await fetch(churchURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify(updatePayload),
	});
	assert.equal(updatedResponse.status, 200);
	const updated = await updatedResponse.json();
	assert.equal(updated.name, updatePayload.name);
	assert.equal(updated.version, created.version + 1);

	const availableWithoutPhoto = await fetch(churchURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({ ...updatePayload, status: "available", version: updated.version }),
	});
	assert.equal(availableWithoutPhoto.status, 400);

	const photoURL = `${churchURL}/photos`;
	const photoMetadata = {
		source: "Test photo source",
		creator: "Test creator",
		license: "Permission granted for this test",
		attribution: "Photo by Test creator",
		description: "Front entrance of the test church",
	};
	const photoQuery = new URLSearchParams({ version: String(updated.version) });
	const encodedPhotoMetadata = Buffer.from(JSON.stringify(photoMetadata)).toString("base64");
	const invalidImage = await fetch(`${photoURL}?${photoQuery}`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"x-photo-metadata": encodedPhotoMetadata,
			"content-type": "image/png",
		},
		body: Buffer.from("not a PNG"),
	});
	assert.equal(invalidImage.status, 400);
	const oversizedImage = await fetch(`${photoURL}?${photoQuery}`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"x-photo-metadata": encodedPhotoMetadata,
			"content-type": "image/png",
		},
		body: Buffer.alloc(3 * 1024 * 1024 + 1),
	});
	assert.equal(oversizedImage.status, 413);

	const cameraPhoto = await sharp({
		create: { width: 32, height: 24, channels: 3, background: "#86745f" },
	})
		.jpeg()
		.withMetadata({ exif: { IFD0: { Artist: "Private camera identifier" } } })
		.toBuffer();
	const uploadResponse = await fetch(`${photoURL}?${photoQuery}`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"x-photo-metadata": encodedPhotoMetadata,
			"content-type": "image/jpeg",
		},
		body: cameraPhoto,
	});
	assert.equal(uploadResponse.status, 200);
	const uploaded = await uploadResponse.json();
	assert.equal(uploaded.photos.length, 1);
	assert.equal(uploaded.primaryPhotoId, uploaded.photos[0].id);
	assert.equal(uploaded.version, updated.version + 1);
	assert.equal(uploaded.photos[0].source, photoMetadata.source);
	assert.match(uploaded.photos[0].originalKey, /^media\/churches\/[0-9a-f-]{36}\/original\.webp$/);
	assert.match(uploaded.photos[0].thumbnailKey, /^media\/churches\/[0-9a-f-]{36}\/thumbnail\.webp$/);
	assert.ok(!JSON.stringify(uploaded).includes("Private camera identifier"));

	const secondPhoto = await sharp({
		create: { width: 40, height: 28, channels: 3, background: "#526f88" },
	}).png().toBuffer();
	const secondPhotoMetadata = { ...photoMetadata, source: "Second archive", description: "A side view of the church" };
	const encodedSecondPhotoMetadata = Buffer.from(JSON.stringify(secondPhotoMetadata)).toString("base64");
	const secondUploadResponse = await fetch(`${photoURL}?version=${uploaded.version}`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"x-photo-metadata": encodedSecondPhotoMetadata,
			"content-type": "image/png",
		},
		body: secondPhoto,
	});
	assert.equal(secondUploadResponse.status, 200);
	const multipleUploaded = await secondUploadResponse.json();
	assert.equal(multipleUploaded.photos.length, 2);
	assert.ok(!output.includes("Private camera identifier"));
	assert.equal(multipleUploaded.photos[1].source, secondPhotoMetadata.source);
	assert.equal(multipleUploaded.photos[1].description, secondPhotoMetadata.description);
	assert.equal(multipleUploaded.primaryPhotoId, uploaded.photos[0].id);
	assert.notEqual(multipleUploaded.photos[1].id, uploaded.photos[0].id);
	assert.notEqual(
		multipleUploaded.photos[1].originalKey.split("/")[2],
		uploaded.photos[0].originalKey.split("/")[2],
	);

	const storedOriginal = await s3.send(new GetObjectCommand({
		Bucket: mediaBucket,
		Key: uploaded.photos[0].originalKey,
	}));
	assert.equal(storedOriginal.ContentType, "image/webp");
	const sanitizedMetadata = await sharp(Buffer.from(await storedOriginal.Body.transformToByteArray())).metadata();
	assert.equal(sanitizedMetadata.format, "webp");
	assert.equal(sanitizedMetadata.exif, undefined);
	const storedThumbnail = await s3.send(new GetObjectCommand({
		Bucket: mediaBucket,
		Key: uploaded.photos[0].thumbnailKey,
	}));
	assert.equal(storedThumbnail.ContentType, "image/webp");
	const sanitizedThumbnail = await sharp(Buffer.from(await storedThumbnail.Body.transformToByteArray())).metadata();
	assert.equal(sanitizedThumbnail.exif, undefined);
	assert.equal((await s3.send(new ListObjectsV2Command({ Bucket: mediaBucket }))).Contents?.length, 4);

	const availableResponse = await fetch(churchURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			...updatePayload,
			status: "available",
			version: multipleUploaded.version,
		}),
	});
	assert.equal(availableResponse.status, 200);
	const available = await availableResponse.json();
	assert.equal(available.status, "available");
	assert.equal(available.enabled, true);

	const orderResponse = await fetch(photoURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			version: available.version,
			photoIds: [multipleUploaded.photos[1].id, uploaded.photos[0].id],
			primaryPhotoId: multipleUploaded.photos[1].id,
		}),
	});
	assert.equal(orderResponse.status, 200);
	const ordered = await orderResponse.json();
	assert.equal(ordered.version, available.version + 1);
	const arbitraryKeyOrder = await fetch(photoURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			version: ordered.version,
			photoIds: [multipleUploaded.photos[1].originalKey, uploaded.photos[0].id],
			primaryPhotoId: multipleUploaded.photos[1].originalKey,
		}),
	});
	assert.equal(arbitraryKeyOrder.status, 400);

	const staleUpdate = await fetch(churchURL, {
		method: "PUT",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify(updatePayload),
	});
	assert.equal(staleUpdate.status, 409);

	const archivedResponse = await fetch(churchURL, {
		method: "PATCH",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({ status: "archived", version: ordered.version }),
	});
	assert.equal(archivedResponse.status, 200);
	const archived = await archivedResponse.json();
	assert.equal(archived.status, "archived");
	assert.equal(archived.enabled, false);
	assert.equal((await fetch(churchURL, { headers: { cookie: adminCookie } })).status, 200);
	const removePhoto = await fetch(`${photoURL}/${multipleUploaded.photos[1].id}`, {
		method: "DELETE",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({ version: archived.version }),
	});
	assert.equal(removePhoto.status, 200);
	const removed = await removePhoto.json();
	assert.equal(removed.photos.length, 1);
	assert.equal(removed.primaryPhotoId, uploaded.photos[0].id);
	assert.equal(removed.status, "archived");
	assert.equal((await s3.send(new GetObjectCommand({
		Bucket: mediaBucket,
		Key: uploaded.photos[0].originalKey,
	}))).ContentType, "image/webp");
	const removeLastPhoto = await fetch(`${photoURL}/${uploaded.photos[0].id}`, {
		method: "DELETE",
		headers: {
			cookie: adminCookie,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
			"content-type": "application/json",
		},
		body: JSON.stringify({ version: removed.version }),
	});
	assert.equal(removeLastPhoto.status, 200);
	assert.equal((await removeLastPhoto.json()).photos.length, 0);

	const localPort = await freePort();
	const localURL = `http://localhost:${localPort}`;
	const localEnv = {
		...env,
		NUXT_APP_URL: localURL,
		NUXT_IGNORE_LOCK: "1",
	};
	let localServer;
	let localUpload;
	try {
		localServer = startNuxt(localPort, localEnv);
		await waitForNuxt(localServer, localURL);
		const localChurchURL = `${localURL}/api/admin/churches/${created.id}`;
		const localPhotoURL = `${localChurchURL}/photos`;
		const localChurchResponse = await fetch(localChurchURL, { headers: { cookie: adminCookie } });
		assert.equal(localChurchResponse.status, 200);
		const localChurch = await localChurchResponse.json();
		const localPhoto = await sharp({
			create: { width: 48, height: 36, channels: 3, background: "#657d91" },
		}).jpeg().toBuffer();
		const localUploadResponse = await fetch(`${localPhotoURL}?version=${localChurch.version}`, {
			method: "POST",
			headers: {
				cookie: adminCookie,
				origin: localURL,
				"x-csrf-token": session.csrfToken,
				"x-photo-metadata": encodedPhotoMetadata,
				"content-type": "image/jpeg",
			},
			body: localPhoto,
		});
		assert.equal(localUploadResponse.status, 200, output);
		localUpload = await localUploadResponse.json();
		const localImageURL = `${mediaEndpoint}/${mediaBucket}/${localUpload.photos[0].thumbnailKey}`;
		const localImage = await fetch(localImageURL);
		assert.equal(localImage.status, 200);
		assert.match(localImage.headers.get("content-type") ?? "", /image\/webp/);
		assert.equal((await sharp(Buffer.from(await localImage.arrayBuffer())).metadata()).format, "webp");
		assert.equal(localUpload.mediaKey, localUpload.photos[0].thumbnailKey);

		await stopNuxt(localServer);
		localServer = startNuxt(localPort, localEnv);
		await waitForNuxt(localServer, localURL);
		const persistedChurch = await fetch(localChurchURL, { headers: { cookie: adminCookie } });
		assert.equal(persistedChurch.status, 200);
		assert.equal((await persistedChurch.json()).photos[0].id, localUpload.photos[0].id);
		const persistedImage = await fetch(localImageURL);
		assert.equal(persistedImage.status, 200);
		assert.equal((await sharp(Buffer.from(await persistedImage.arrayBuffer())).metadata()).format, "webp");
	} finally {
		await stopNuxt(localServer);
		if (localUpload) {
			await Promise.all([
				s3.send(new DeleteObjectCommand({ Bucket: mediaBucket, Key: localUpload.photos[0].originalKey })),
				s3.send(new DeleteObjectCommand({ Bucket: mediaBucket, Key: localUpload.photos[0].thumbnailKey })),
			]);
		}
	}

	await Promise.all(churches.map((church) => dynamodbDocument.send(new PutCommand({
		TableName: churchesTable,
		Item: church,
	}))));
	const challengePhotos = [uploaded.photos[0], multipleUploaded.photos[1]];
	await dynamodbDocument.send(new PutCommand({
		TableName: churchesTable,
		Item: {
			id: created.id,
			name: created.name,
			location: `${created.place}, ${created.country}`,
			coordinates: created.coordinates,
			clue: created.clue,
			historicalDescription: created.historicalDescription,
			mediaKey: challengePhotos[0].thumbnailKey,
			enabled: true,
			management: {
				status: "available",
				place: created.place,
				country: created.country,
				address: created.address,
				difficulty: created.difficulty,
				tags: created.tags,
				photos: challengePhotos,
				primaryPhotoId: challengePhotos[0].id,
				version: 1,
			},
		},
	}));
	const amsterdamToday = new Intl.DateTimeFormat("sv-SE", {
		timeZone: "Europe/Amsterdam",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date());
	const challengeDate = new Date(`${amsterdamToday}T12:00:00.000Z`);
	const scheduledDate = challengeDate.toISOString().slice(0, 10);
	const challengeURL = `${baseURL}/api/admin/challenges/${scheduledDate}`;
	const challengeHeaders = {
		cookie: adminCookie,
		origin: baseURL,
		"x-csrf-token": session.csrfToken,
		"content-type": "application/json",
	};
	const rounds = [
		...churches.slice(0, 4).map((church) => ({ churchId: church.id, photoId: null })),
		{ churchId: created.id, photoId: challengePhotos[1].id },
	];
	const savedDraft = await fetch(challengeURL, {
		method: "PUT",
		headers: challengeHeaders,
		body: JSON.stringify({ version: null, rounds }),
	});
	assert.equal(savedDraft.status, 200, output);
	const draftChallenge = (await savedDraft.json()).challenge;
	assert.equal(draftChallenge.version, 1);
	assert.equal(draftChallenge.status, "draft");
	const staleDraft = await fetch(challengeURL, {
		method: "PUT",
		headers: challengeHeaders,
		body: JSON.stringify({ version: 1, rounds }),
	});
	assert.equal(staleDraft.status, 200);
	const updatedDraft = (await staleDraft.json()).challenge;
	assert.equal(updatedDraft.version, 2);
	const staleWrite = await fetch(challengeURL, {
		method: "PUT",
		headers: challengeHeaders,
		body: JSON.stringify({ version: 1, rounds }),
	});
	assert.equal(staleWrite.status, 409);

	const duplicateDate = new Date(challengeDate);
	duplicateDate.setUTCDate(duplicateDate.getUTCDate() + 1);
	const duplicateURL = `${baseURL}/api/admin/challenges/${duplicateDate.toISOString().slice(0, 10)}`;
	const duplicateDraft = await fetch(duplicateURL, {
		method: "PUT",
		headers: challengeHeaders,
		body: JSON.stringify({
			version: null,
			rounds: rounds.map((round, index) => ({
				...round,
				churchId: index === 4 ? rounds[0].churchId : round.churchId,
			})),
		}),
	});
	assert.equal(duplicateDraft.status, 200);
	const duplicateCheck = await fetch(`${duplicateURL}/validate`, {
		method: "POST",
		headers: challengeHeaders,
		body: JSON.stringify({ version: 1 }),
	});
	assert.equal(duplicateCheck.status, 400);
	assert.equal((await fetch(`${baseURL}/api/admin/challenges/2026-02-30`, {
		headers: { cookie: adminCookie },
	})).status, 400);

	const validation = await fetch(`${challengeURL}/validate`, {
		method: "POST",
		headers: challengeHeaders,
		body: JSON.stringify({ version: updatedDraft.version }),
	});
	assert.equal(validation.status, 200);
	assert.deepEqual(await validation.json(), { valid: true });
	const previewResponse = await fetch(`${challengeURL}/preview`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(previewResponse.status, 200);
	const preview = await previewResponse.json();
	assert.equal(preview.rounds.length, 5);
	assert.equal(preview.rounds[0].clue, churches[0].clue);
	assert.equal(preview.rounds[0].reveal.name, churches[0].name);
	const concurrentPublications = await Promise.all([0, 1].map(() => fetch(`${challengeURL}/publish`, {
		method: "POST",
		headers: challengeHeaders,
		body: JSON.stringify({ version: updatedDraft.version }),
	})));
	assert.deepEqual(concurrentPublications.map((response) => response.status).sort(), [200, 409]);
	const published = (await concurrentPublications.find((response) => response.status === 200).json()).challenge;
	assert.equal(published.status, "published");
	assert.equal(published.version, updatedDraft.version + 1);
	assert.equal(published.publishedSnapshot.length, 5);
	assert.deepEqual(published.publishedSnapshot.map((round) => round.id), [...churches.slice(0, 4).map((church) => church.id), created.id]);
	assert.equal(published.publishedSnapshot[4].mediaKey, challengePhotos[1].thumbnailKey);
	assert.equal((await fetch(`${challengeURL}/publish`, {
		method: "POST",
		headers: challengeHeaders,
		body: JSON.stringify({ version: updatedDraft.version }),
	})).status, 409);
	assert.equal((await fetch(challengeURL, {
		method: "PUT",
		headers: challengeHeaders,
		body: JSON.stringify({ version: published.version, rounds }),
	})).status, 409);
	const calendar = await fetch(`${baseURL}/api/admin/challenges?month=${scheduledDate.slice(0, 7)}`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(calendar.status, 200);
	assert.ok((await calendar.json()).entries.some((entry) => entry.date === scheduledDate && entry.status === "published"));

	const dashboardResponse = await fetch(`${baseURL}/api/admin/dashboard`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(dashboardResponse.status, 200);
	assert.match(dashboardResponse.headers.get("cache-control") ?? "", /no-store/);
	const dashboardText = await dashboardResponse.text();
	const dashboard = JSON.parse(dashboardText);
	assert.equal(dashboard.today, amsterdamToday);
	assert.equal(dashboard.days.find((day) => day.date === scheduledDate)?.status, "published");
	assert.equal(dashboard.days.find((day) => day.date === duplicateDate.toISOString().slice(0, 10))?.status, "draft");
	assert.ok(dashboard.catalog.eligible >= 5);
	assert.ok(!dashboardText.includes(churches[0].id));
	assert.ok(!dashboardText.includes(churches[0].name));
	assert.ok(!dashboardText.includes(String(churches[0].coordinates.lat)));

	const usageResponse = await fetch(`${catalogURL}?search=${encodeURIComponent(churches[0].name)}`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(usageResponse.status, 200);
	const usage = await usageResponse.json();
	assert.equal(usage.items[0].publishedChallengeCount, 1);
	assert.equal(usage.items[0].lastPublishedChallengeDate, scheduledDate);
	const publicDaily = await fetch(`${baseURL}/api/daily`);
	assert.equal(publicDaily.status, 200);
	const publicDailyBody = await publicDaily.text();
	assert.ok(!publicDailyBody.includes(churches[0].name));
	assert.ok(!publicDailyBody.includes(churches[0].id));
	assert.ok(!publicDailyBody.includes(String(churches[0].coordinates.lat)));

	if (process.env.ADMIN_BROWSER_E2E === "true") {
		const archivedAfterPublication = await fetch(churchURL, {
			method: "PATCH",
			headers: challengeHeaders,
			body: JSON.stringify({ status: "archived", version: 1 }),
		});
		assert.equal(archivedAfterPublication.status, 200);
		const { chromium, expect } = await import("@playwright/test");
		const browser = await chromium.launch({ headless: true });
		try {
			const context = await browser.newContext();
			await context.addInitScript(() => {
				Object.defineProperty(navigator, "share", {
					value: async (data) => { window.sharedResult = data.text; },
				});
			});
			const page = await context.newPage();
			await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
			await page.goto(`${baseURL}/`);
			await page.getByRole("link", { name: "Speel de dagelijkse uitdaging." }).click();
			const selected = [...churches.slice(0, 4), created];
			for (let index = 0; index < selected.length; index++) {
				await expect(page.locator(".game-heading__round")).toHaveText(`Kerk ${index + 1} van 5`);
				if (index === 0) {
					await page.reload();
					await expect(page.locator(".game-heading__round")).toHaveText("Kerk 1 van 5");
				}
				await page.getByText("Marker plaatsen met coördinaten").click();
				await page.getByLabel("Breedtegraad").fill(String(selected[index].coordinates.lat));
				await page.getByLabel("Lengtegraad").fill(String(selected[index].coordinates.lng));
				await page.getByRole("button", { name: "Plaats marker" }).click();
				await page.getByRole("button", { name: "Bevestig je gok" }).click();
				await expect(page.locator(".reveal-card h2")).toHaveText(selected[index].name);
				await expect(page.locator(".round-points strong")).toHaveText("+1.000");
				if (index === 0) {
					await page.reload();
					await expect(page.locator(".reveal-card h2")).toHaveText(selected[index].name);
				}
				await page.getByRole("button", { name: index === 4 ? "Bekijk je resultaat" : "Volgende kerk" }).click();
			}
			await expect(page.locator(".results-hero__score strong")).toHaveText("5.000");
			await page.getByRole("button", { name: /Deel je score/ }).click();
			await expect.poll(() => page.evaluate(() => window.sharedResult)).toBeTruthy();
			const shared = await page.evaluate(() => window.sharedResult);
			for (const church of selected) assert.ok(!shared.includes(church.name));
			await context.close();
		} finally {
			await browser.close();
		}
	}

	await dynamodb.send(new DeleteTableCommand({ TableName: challengesTable }));
	try {
		const failedDashboard = await fetch(`${baseURL}/api/admin/dashboard`, {
			headers: { cookie: adminCookie },
		});
		assert.equal(failedDashboard.status, 500);
		assert.match(failedDashboard.headers.get("cache-control") ?? "", /no-store/);
		assert.equal((await failedDashboard.json()).catalog, undefined);
	} finally {
		await dynamodb.send(new CreateTableCommand({
			TableName: challengesTable,
			AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
			KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
			BillingMode: "PAY_PER_REQUEST",
		}));
		await waitUntilTableExists({ client: dynamodb, maxWaitTime: 30 }, { TableName: challengesTable });
	}

	const crossOriginLogout = await fetch(`${baseURL}/api/auth/logout`, {
		method: "POST",
		headers: {
			cookie: adminCookie,
			origin: "https://attacker.example",
			"x-csrf-token": session.csrfToken,
		},
	});
	assert.equal(crossOriginLogout.status, 403);
	const stillAuthenticated = await fetch(`${baseURL}/api/admin/session`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(stillAuthenticated.status, 200);

	const revokedPort = await freePort();
	const revokedServer = startNuxt(revokedPort, {
		...env,
		NUXT_ADMIN_EMAILS: "other@example.test",
		NUXT_IGNORE_LOCK: "1",
	});
	const revokedBaseURL = `http://localhost:${revokedPort}`;
	let revoked;
	const revokedDeadline = Date.now() + 120_000;
	while (Date.now() < revokedDeadline) {
		if (revokedServer.exitCode !== null) throw new Error(`Nuxt exited: ${output}`);
		try {
			revoked = await fetch(`${revokedBaseURL}/api/admin/session`, {
				headers: { cookie: adminCookie },
			});
			if (revoked.status === 403) break;
		} catch {
			// The restarted server is still starting.
		}
		await new Promise((resolveWait) => setTimeout(resolveWait, 500));
	}
	assert.equal(revoked?.status, 403);
	const revokedDashboard = await fetch(`${revokedBaseURL}/api/admin/dashboard`, {
		headers: { cookie: adminCookie },
	});
	assert.equal(revokedDashboard.status, 403);
	assert.match(revokedDashboard.headers.get("cache-control") ?? "", /no-store/);
	await stopNuxt(revokedServer);
	const logout = await fetch(`${baseURL}/api/auth/logout`, {
		method: "POST",
		headers: {
			cookie: `${adminCookie}; kerkrader_session=anonymous-game-cookie`,
			origin: baseURL,
			"x-csrf-token": session.csrfToken,
		},
	});
	assert.equal(logout.status, 200);
	assert.equal((await logout.json()).loggedOut, true);
	const logoutCookie = logout.headers.get("set-cookie") ?? "";
	assert.match(logoutCookie, /kerkrader_admin=;/);
	assert.ok(!logoutCookie.includes("kerkrader_session="));
});
