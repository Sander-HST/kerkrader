import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
	DynamoDBClient,
	DescribeTableCommand,
} from "@aws-sdk/client-dynamodb";

const endpoint =
	process.env.NUXT_DYNAMODB_ENDPOINT || process.env.DYNAMODB_ENDPOINT;
const useLocal =
	process.env.NUXT_DYNAMODB_USE_LOCAL === "true" ||
	process.env.DYNAMODB_USE_LOCAL === "true";
const tableName =
	process.env.NUXT_DYNAMODB_CHURCHES_TABLE ||
	process.env.DYNAMODB_CHURCHES_TABLE ||
	"churches";

if (!useLocal || !endpoint) {
	throw new Error(
		"Set NUXT_DYNAMODB_USE_LOCAL=true and NUXT_DYNAMODB_ENDPOINT to run the DynamoDB Local integration test.",
	);
}

const client = new DynamoDBClient({
	region: process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
	endpoint,
	credentials: {
		accessKeyId: "local",
		secretAccessKey: "local",
	},
});

after(() => client.destroy());

test("connects to DynamoDB Local and finds the churches table", async () => {
	const result = await client.send(
		new DescribeTableCommand({ TableName: tableName }),
	);
	assert.equal(result.Table?.TableName, tableName);
	assert.equal(result.Table?.KeySchema?.[0]?.AttributeName, "id");
	assert.equal(result.Table?.KeySchema?.[0]?.KeyType, "HASH");
});
