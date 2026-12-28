import { GetCommand, PutCommand, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { H3Event } from "h3";
import type { ChurchSnapshot } from "./game-sessions";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export interface ChallengeRoundDraft {
	churchId: string | null;
	photoId: string | null;
}

export interface PublishedChallengeRound extends ChurchSnapshot {
	roundId: string;
	sourceVersion: number;
}

export interface DailyChallengeRecord {
	id: string;
	status: "draft" | "published";
	version: number;
	rounds: ChallengeRoundDraft[];
	createdAt: string;
	updatedAt: string;
	publishedAt?: string;
	publishedSnapshot?: PublishedChallengeRound[];
}

function tableName(event: H3Event): string {
	return useRuntimeConfig(event).dynamodbChallengesTable;
}

export async function getChallenge(date: string, event: H3Event): Promise<DailyChallengeRecord | undefined> {
	const result = await dynamoDbDocumentClient.send(new GetCommand({
		TableName: tableName(event),
		Key: { id: date },
		ConsistentRead: true,
	}));
	return result.Item as DailyChallengeRecord | undefined;
}

export async function listChallengesForMonth(month: string, event: H3Event): Promise<DailyChallengeRecord[]> {
	const challenges: DailyChallengeRecord[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: tableName(event),
			FilterExpression: "begins_with(#id, :month)",
			ExpressionAttributeNames: { "#id": "id" },
			ExpressionAttributeValues: { ":month": month },
			ConsistentRead: true,
			ExclusiveStartKey: lastKey,
		}));
		challenges.push(...(result.Items as DailyChallengeRecord[] ?? []));
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return challenges;
}

export async function listChallengeStatusesFrom(
	date: string,
	event: H3Event,
): Promise<Pick<DailyChallengeRecord, "id" | "status">[]> {
	const challenges: Pick<DailyChallengeRecord, "id" | "status">[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: tableName(event),
			FilterExpression: "#id >= :date",
			ProjectionExpression: "#id, #status",
			ExpressionAttributeNames: { "#id": "id", "#status": "status" },
			ExpressionAttributeValues: { ":date": date },
			ConsistentRead: true,
			ExclusiveStartKey: lastKey,
		}));
		challenges.push(...(result.Items as Pick<DailyChallengeRecord, "id" | "status">[] ?? []));
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return challenges;
}

export async function saveChallengeDraft(
	challenge: DailyChallengeRecord,
	expectedVersion: number | null,
	event: H3Event,
): Promise<DailyChallengeRecord> {
	const version = expectedVersion === null ? 1 : expectedVersion + 1;
	const item: DailyChallengeRecord = {
		...challenge,
		status: "draft",
		version,
		updatedAt: new Date().toISOString(),
	};
	try {
		await dynamoDbDocumentClient.send(new PutCommand({
			TableName: tableName(event),
			Item: item,
			ConditionExpression: expectedVersion === null
				? "attribute_not_exists(id)"
				: "attribute_exists(id) AND #status = :draft AND #version = :version",
			...(expectedVersion === null ? {} : {
				ExpressionAttributeNames: { "#status": "status", "#version": "version" },
				ExpressionAttributeValues: { ":draft": "draft", ":version": expectedVersion },
			}),
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "De uitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
		}
		throw error;
	}
	return item;
}

export async function publishChallenge(
	challenge: DailyChallengeRecord,
	expectedVersion: number,
	publishedSnapshot: PublishedChallengeRound[],
	event: H3Event,
): Promise<DailyChallengeRecord> {
	const item: DailyChallengeRecord = {
		...challenge,
		status: "published",
		version: expectedVersion + 1,
		updatedAt: new Date().toISOString(),
		publishedAt: new Date().toISOString(),
		publishedSnapshot,
	};
	try {
		const { dynamodbChurchesTable } = useRuntimeConfig(event);
		await dynamoDbDocumentClient.send(new TransactWriteCommand({
			TransactItems: [
				...publishedSnapshot.map((round) => {
					const legacy = round.sourceVersion === 0;
					const expressionAttributeNames: Record<string, string> = legacy
						? { "#management": "management", "#version": "version" }
						: { "#management": "management", "#version": "version", "#status": "status" };
					const expressionAttributeValues: Record<string, string | boolean | number> = legacy
						? { ":enabled": true }
						: { ":enabled": true, ":churchVersion": round.sourceVersion, ":available": "available" };
					return {
						ConditionCheck: {
							TableName: dynamodbChurchesTable,
							Key: { id: round.id },
							ConditionExpression: legacy
								? "enabled = :enabled AND attribute_not_exists(#management.#version)"
								: "enabled = :enabled AND #management.#version = :churchVersion AND #management.#status = :available",
							ExpressionAttributeNames: expressionAttributeNames,
							ExpressionAttributeValues: expressionAttributeValues,
						},
					};
				}),
				{
					Put: {
						TableName: tableName(event),
						Item: item,
						ConditionExpression: "attribute_exists(id) AND #status = :draft AND #version = :version",
						ExpressionAttributeNames: { "#status": "status", "#version": "version" },
						ExpressionAttributeValues: { ":draft": "draft", ":version": expectedVersion },
					},
				},
			],
		}));
	} catch (error) {
		if (error instanceof Error &&
			(error.name === "ConditionalCheckFailedException" || error.name === "TransactionCanceledException")) {
			throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
		}
		throw error;
	}
	return item;
}

export async function getPublishedChallengeUsage(event: H3Event): Promise<Map<string, { count: number; lastDate: string | null }>> {
	const usage = new Map<string, { count: number; lastDate: string | null }>();
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: tableName(event),
			FilterExpression: "#status = :published",
			ExpressionAttributeValues: { ":published": "published" },
			ProjectionExpression: "#id, #status, rounds",
			ExpressionAttributeNames: { "#id": "id", "#status": "status" },
			ConsistentRead: true,
			ExclusiveStartKey: lastKey,
		}));
		for (const challenge of result.Items as DailyChallengeRecord[] ?? []) {
			for (const round of challenge.rounds) {
				if (!round.churchId) continue;
				const current = usage.get(round.churchId) ?? { count: 0, lastDate: null };
				current.count += 1;
				if (current.lastDate === null || challenge.id > current.lastDate) current.lastDate = challenge.id;
				usage.set(round.churchId, current);
			}
		}
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return usage;
}
