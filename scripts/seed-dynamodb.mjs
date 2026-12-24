import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { churches } from "./church-seed-data.mjs";
import { churchesTable, client } from "./local-dynamodb.mjs";

const documentClient = DynamoDBDocumentClient.from(client);
try {
	for (const church of churches) {
		await documentClient.send(new PutCommand({ TableName: churchesTable, Item: church }));
	}
	console.info(`Seeded ${churches.length} churches in "${churchesTable}".`);
} finally {
	client.destroy();
}
