import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient, waitUntilTableExists } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { sealSession } from "h3";

function localEndpoint(value) {
	const url = new URL(value);
	if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
		throw new Error("Integration test endpoints must be loopback HTTP URLs.");
	}
	return url.origin;
}

test("packaged Lambda accepts an authenticated exact-3MiB binary upload", async (t) => {
	const dynamoEndpoint = localEndpoint(process.env.TEST_DYNAMODB_ENDPOINT || "http://127.0.0.1:8000");
	const mediaEndpoint = localEndpoint(process.env.TEST_MEDIA_ENDPOINT || "http://127.0.0.1:9000");
	const suffix = randomUUID();
	const table = `test-lambda-upload-${suffix}`;
	const bucket = `test-lambda-upload-${suffix}`;
	const credentials = {
		accessKeyId: process.env.TEST_MEDIA_ACCESS_KEY || "kerkrader_local",
		secretAccessKey: process.env.TEST_MEDIA_SECRET_KEY || "kerkrader_local_dev_only",
	};
	const dynamo = new DynamoDBClient({ endpoint: dynamoEndpoint, region: "eu-west-1", credentials: { accessKeyId: "local", secretAccessKey: "local" } });
	const document = DynamoDBDocumentClient.from(dynamo);
	const s3 = new S3Client({ endpoint: mediaEndpoint, forcePathStyle: true, region: "eu-west-1", credentials });
	let tableCreated = false;
	let bucketCreated = false;
	t.after(async () => {
		try {
			if (bucketCreated) {
				const objects = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
				for (const item of objects.Contents || []) {
					await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.Key }));
				}
				await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
			}
		} finally {
			if (tableCreated) await dynamo.send(new DeleteTableCommand({ TableName: table }));
			dynamo.destroy();
			s3.destroy();
		}
	});

	await dynamo.send(new CreateTableCommand({
		TableName: table, BillingMode: "PAY_PER_REQUEST",
		AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
		KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
	}));
	tableCreated = true;
	await waitUntilTableExists({ client: dynamo, maxWaitTime: 30 }, { TableName: table });
	await s3.send(new CreateBucketCommand({ Bucket: bucket }));
	bucketCreated = true;
	await document.send(new PutCommand({ TableName: table, Item: {
		id: "test-church", name: "Testkerk", location: "Test", coordinates: { lat: 52, lng: 5 },
		clue: "Test", historicalDescription: "Test", mediaKey: "", enabled: true,
	} }));

	const password = "test-only-session-secret-at-least-32-characters";
	Object.assign(process.env, {
		NUXT_APP_SECRET: password, NUXT_APP_URL: "https://example.test", NUXT_ADMIN_EMAILS: "admin@example.test",
		NUXT_DYNAMODB_ENDPOINT: dynamoEndpoint, NUXT_DYNAMODB_USE_LOCAL: "true", NUXT_DYNAMODB_CHURCHES_TABLE: table,
		NUXT_MEDIA_BUCKET: bucket, NUXT_MEDIA_ENDPOINT: mediaEndpoint, NUXT_MEDIA_USE_LOCAL: "true",
		NUXT_MEDIA_ACCESS_KEY: credentials.accessKeyId, NUXT_MEDIA_SECRET_KEY: credentials.secretAccessKey,
	});
	delete process.env.NUXT_ADMIN_SECRET_ID;
	const lambdaDir = pathToFileURL(`${resolve(process.env.LAMBDA_ARTIFACT_DIR || ".output/lambda/server")}/`);
	const { default: sharp } = await import(new URL("node_modules/sharp/dist/index.mjs", lambdaDir));
	const webp = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#123456" } }).webp().toBuffer();
	const image = Buffer.alloc(3 * 1024 * 1024);
	webp.copy(image);
	const csrf = "test-csrf-token";
	const session = {
		id: randomUUID(), createdAt: Date.now(),
		data: { identity: { sub: "test", email: "admin@example.test", name: "Test" }, csrfToken: csrf, expiresAt: Date.now() + 600000 },
	};
	const cookie = await sealSession({ context: { sessions: { kerkrader_admin: session } } }, { name: "kerkrader_admin", password, maxAge: 28800 });
	const path = "/api/admin/churches/test-church/photos";
	const metadata = Buffer.from(JSON.stringify({ source: "Test", creator: "Test", license: "Test", attribution: "Test", description: "Test" })).toString("base64");
	const event = {
		version: "2.0", routeKey: "$default", rawPath: path, rawQueryString: "version=0", queryStringParameters: { version: "0" },
		headers: {
			host: "example.test", origin: "https://example.test", "content-type": "image/webp",
			"content-length": String(image.length), "x-csrf-token": csrf, "x-photo-metadata": metadata,
		},
		cookies: [`kerkrader_admin=${encodeURIComponent(cookie)}`],
		requestContext: {
			accountId: "123456789012", apiId: "example", domainName: "example.test", domainPrefix: "example",
			http: { method: "POST", path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
			requestId: "test-request", routeKey: "$default", stage: "$default", timeEpoch: 1767225600000,
		},
		body: image.toString("base64"), isBase64Encoded: true,
	};
	assert.ok(Buffer.byteLength(JSON.stringify(event)) < 6 * 1024 * 1024);
	const { handler } = await import(new URL("index.mjs", lambdaDir));
	const response = await handler(event, {});
	assert.equal(response.statusCode, 200, response.body);
	const photo = JSON.parse(response.body).photos[0];
	for (const key of [photo.originalKey, photo.thumbnailKey]) {
		const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
		assert.equal((await sharp(Buffer.from(await object.Body.transformToByteArray())).metadata()).format, "webp");
	}
});
