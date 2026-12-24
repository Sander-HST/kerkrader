import { GetCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import type { H3Event } from "h3";
import type { ChurchMediaObjectKey, Coordinates } from "../../app/game/models";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export type ChurchMedia = {
	originalKey: `media/churches/${string}/original.webp`;
	thumbnailKey: `media/churches/${string}/thumbnail.webp`;
};

export type Church = {
	id: string;
	name: string;
	location: string;
	coordinates: Coordinates;
	clue: string;
	historicalDescription: string;
	mediaKey: ChurchMediaObjectKey;
	enabled: boolean;
	media?: ChurchMedia;
	[key: string]: unknown;
};

export async function getActiveChurches(event: H3Event): Promise<Church[]> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const churches: Church[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: dynamodbChurchesTable,
			FilterExpression: "enabled = :enabled",
			ExpressionAttributeValues: { ":enabled": true },
			ExclusiveStartKey: lastKey,
			ConsistentRead: true,
		}));
		churches.push(...(result.Items as Church[] ?? []));
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return churches;
}

export async function getChurchById(id: string, event: H3Event) {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const result = await dynamoDbDocumentClient.send(
		new GetCommand({
			TableName: dynamodbChurchesTable,
			Key: { id },
			ConsistentRead: true,
		}),
	);

	return result.Item as Church | undefined;
}

export async function saveChurch(church: Church, event: H3Event) {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	await dynamoDbDocumentClient.send(
		new PutCommand({
			TableName: dynamodbChurchesTable,
			Item: church,
		}),
	);
}
