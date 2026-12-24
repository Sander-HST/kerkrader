import {
	CreateTableCommand,
	DynamoDBClient,
	DescribeTableCommand,
	ResourceInUseException,
	ResourceNotFoundException,
} from "@aws-sdk/client-dynamodb";
import { waitUntilTableExists } from "@aws-sdk/client-dynamodb";

const endpoint = process.env.NUXT_DYNAMODB_ENDPOINT || process.env.DYNAMODB_ENDPOINT;
const useLocal =
	process.env.NUXT_DYNAMODB_USE_LOCAL === "true" ||
	process.env.DYNAMODB_USE_LOCAL === "true";

if (!useLocal || !endpoint) {
	throw new Error(
		"Set NUXT_DYNAMODB_USE_LOCAL=true and NUXT_DYNAMODB_ENDPOINT before initializing the local database.",
	);
}

const tableName =
	process.env.NUXT_DYNAMODB_CHURCHES_TABLE ||
	process.env.DYNAMODB_CHURCHES_TABLE ||
	"churches";
const client = new DynamoDBClient({
	region: process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
	endpoint,
	credentials: {
		accessKeyId: "local",
		secretAccessKey: "local",
	},
});

try {
	try {
		await client.send(new DescribeTableCommand({ TableName: tableName }));
		console.info(`DynamoDB Local table "${tableName}" already exists.`);
	} catch (error) {
		if (!(error instanceof ResourceNotFoundException)) {
			throw error;
		}

		try {
			await client.send(
				new CreateTableCommand({
					TableName: tableName,
					AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
					KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
					BillingMode: "PAY_PER_REQUEST",
				}),
			);
			console.info(`Created DynamoDB Local table "${tableName}".`);
		} catch (createError) {
			if (!(createError instanceof ResourceInUseException)) {
				throw createError;
			}
		}

		await waitUntilTableExists(
			{ client, maxWaitTime: 30 },
			{ TableName: tableName },
		);
	}
} finally {
	client.destroy();
}
