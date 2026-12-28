import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { createError } from "h3";
import type { H3Event } from "h3";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export type PendingMediaCleanup = {
	id: string;
	recordType: "media-cleanup";
	churchId: string;
	keys: [string, string];
	status: "pending";
	attempts: number;
	createdAt: number;
	nextAttemptAt: number;
};

function tableName(event: H3Event): string {
	const table = useRuntimeConfig(event).dynamodbMediaCleanupsTable;
	if (typeof table !== "string" || !table.trim()) {
		throw createError({ statusCode: 503, statusMessage: "Media cleanup is unavailable." });
	}
	return table;
}

export async function savePendingMediaCleanup(
	record: PendingMediaCleanup,
	event: H3Event,
): Promise<void> {
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: tableName(event),
		Item: record,
		ConditionExpression: "attribute_not_exists(#id)",
		ExpressionAttributeNames: { "#id": "id" },
	}));
}
