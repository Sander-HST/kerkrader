import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { H3Event } from "h3";
import type { GameSession } from "../../app/game/models";
import type { Church } from "./churches";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export type ChurchSnapshot = Pick<
	Church,
	"id" | "name" | "location" | "coordinates" | "clue" | "historicalDescription" | "mediaKey"
>;

export interface StoredGame {
	id: string;
	version: number;
	expiresAt: number;
	churchIds: string[];
	churchSnapshot?: ChurchSnapshot[];
	session: GameSession;
}

export async function getGame(id: string, event: H3Event): Promise<StoredGame | undefined> {
	const result = await dynamoDbDocumentClient.send(new GetCommand({
		TableName: useRuntimeConfig(event).dynamodbSessionsTable,
		Key: { id },
		ConsistentRead: true,
	}));
	return result.Item as StoredGame | undefined;
}

export async function createGame(game: StoredGame, event: H3Event): Promise<void> {
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: useRuntimeConfig(event).dynamodbSessionsTable,
		Item: game,
		ConditionExpression: "attribute_not_exists(id)",
	}));
}

export async function updateGame(game: StoredGame, event: H3Event): Promise<void> {
	try {
		await dynamoDbDocumentClient.send(new PutCommand({
			TableName: useRuntimeConfig(event).dynamodbSessionsTable,
			Item: { ...game, version: game.version + 1 },
			ConditionExpression: "version = :version AND expiresAt > :now",
			ExpressionAttributeValues: { ":version": game.version, ":now": Math.floor(Date.now() / 1000) },
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "Game changed; refresh and try again." });
		}
		throw error;
	}
}
