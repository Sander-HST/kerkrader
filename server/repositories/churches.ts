import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { H3Event } from "h3";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export type ChurchMedia = {
	originalKey: `media/churches/${string}/original.webp`;
	thumbnailKey: `media/churches/${string}/thumbnail.webp`;
};

export type Church = {
	id: string;
	media?: ChurchMedia;
	[key: string]: unknown;
};

export async function getChurchById(id: string, event: H3Event) {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const result = await dynamoDbDocumentClient.send(
		new GetCommand({
			TableName: dynamodbChurchesTable,
			Key: { id },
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
