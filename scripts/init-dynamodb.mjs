import {
	CreateTableCommand,
	DescribeTableCommand,
	DescribeTimeToLiveCommand,
	ResourceInUseException,
	ResourceNotFoundException,
	UpdateTimeToLiveCommand,
	waitUntilTableExists,
} from "@aws-sdk/client-dynamodb";
import {
	challengesTable,
	churchesTable,
	client,
	mediaCleanupsTable,
	researchIntegrationsTable,
	sessionsTable,
} from "./local-dynamodb.mjs";

try {
	for (const tableName of [churchesTable, sessionsTable, challengesTable, researchIntegrationsTable, mediaCleanupsTable]) {
		let tableExists = false;
		for (let attempt = 1; attempt <= 30; attempt += 1) {
			try {
				await client.send(new DescribeTableCommand({ TableName: tableName }));
				tableExists = true;
				console.info(`DynamoDB Local table "${tableName}" already exists.`);
				break;
			} catch (error) {
				if (error instanceof ResourceNotFoundException) break;
				if (attempt === 30) throw error;
				await new Promise((resolve) => setTimeout(resolve, 1000));
			}
		}
		if (!tableExists) {
			try {
				await client.send(new CreateTableCommand({
					TableName: tableName,
					AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
					KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
					BillingMode: "PAY_PER_REQUEST",
				}));
				console.info(`Created DynamoDB Local table "${tableName}".`);
			} catch (error) {
				if (!(error instanceof ResourceInUseException)) throw error;
			}
			await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
		}
	}
	const ttl = await client.send(new DescribeTimeToLiveCommand({ TableName: sessionsTable }));
	if (ttl.TimeToLiveDescription?.TimeToLiveStatus === "DISABLED") {
		await client.send(new UpdateTimeToLiveCommand({
			TableName: sessionsTable,
			TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
		}));
	} else if (ttl.TimeToLiveDescription?.AttributeName !== "expiresAt") {
		throw new Error("The sessions table has TTL configured on a different attribute.");
	}
	const researchTtl = await client.send(new DescribeTimeToLiveCommand({ TableName: researchIntegrationsTable }));
	if (researchTtl.TimeToLiveDescription?.TimeToLiveStatus === "DISABLED") {
		await client.send(new UpdateTimeToLiveCommand({
			TableName: researchIntegrationsTable,
			TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
		}));
	} else if (researchTtl.TimeToLiveDescription?.AttributeName !== "expiresAt") {
		throw new Error("The research integrations table has TTL configured on a different attribute.");
	}
} finally {
	client.destroy();
}
