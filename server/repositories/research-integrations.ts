import {
	GetCommand,
	PutCommand,
	ScanCommand,
	TransactWriteCommand,
	UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { createError } from "h3";
import type { H3Event } from "h3";
import type { Church, ManagedChurch } from "./churches";
import { dynamoDbDocumentClient } from "../utils/dynamodb";

export type ResearchAuditEvent = {
	id: string;
	recordType: "audit";
	serviceId: string | null;
	action: string;
	target: string | null;
	at: string;
	outcome: "success" | "failure";
	statusCode: number;
	expiresAt: number;
};

export type ResearchIdempotencyRecord = {
	id: string;
	recordType: "idempotency";
	tokenId: string;
	requestHash: string;
	response: unknown;
	expiresAt: number;
};

function tableName(event: H3Event): string {
	const table = useRuntimeConfig(event).dynamodbResearchIntegrationsTable;
	if (typeof table !== "string" || !table.trim()) {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
	return table;
}

export async function getResearchIntegrationRecord<T>(
	id: string,
	event: H3Event,
): Promise<T | undefined> {
	const result = await dynamoDbDocumentClient.send(new GetCommand({
		TableName: tableName(event),
		Key: { id },
		ConsistentRead: true,
	}));
	return result.Item as T | undefined;
}

export async function listResearchTokens(event: H3Event, cursor?: string): Promise<{
	items: Array<Record<string, unknown>>;
	nextCursor: string | null;
}> {
	let exclusiveStartKey: Record<string, unknown> | undefined;
	if (cursor) {
		if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
			throw createError({ statusCode: 400, statusMessage: "Invalid pagination cursor." });
		}
		try {
			const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
				Object.keys(parsed).some((key) => key !== "id") ||
				typeof (parsed as Record<string, unknown>).id !== "string" ||
				((parsed as Record<string, unknown>).id as string).length > 256) {
				throw new Error("Invalid cursor");
			}
			exclusiveStartKey = parsed as Record<string, unknown>;
		} catch {
			throw createError({ statusCode: 400, statusMessage: "Invalid pagination cursor." });
		}
	}
	const result = await dynamoDbDocumentClient.send(new ScanCommand({
		TableName: tableName(event),
		Limit: 100,
		FilterExpression: "begins_with(#id, :prefix) AND #recordType = :token",
		ExpressionAttributeNames: {
			"#id": "id", "#recordType": "recordType", "#name": "name",
			"#scopes": "scopes", "#createdAt": "createdAt",
			"#expiresAt": "expiresAt", "#revokedAt": "revokedAt",
		},
		ExpressionAttributeValues: { ":prefix": "token:", ":token": "token" },
		ProjectionExpression: "#id, #recordType, #name, #scopes, #createdAt, #expiresAt, #revokedAt",
		ExclusiveStartKey: exclusiveStartKey,
	}));
	return {
		items: result.Items as Array<Record<string, unknown>> ?? [],
		nextCursor: result.LastEvaluatedKey
			? Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString("base64url")
			: null,
	};
}

export async function createResearchTokenRecord(
	token: Record<string, unknown>,
	audit: ResearchAuditEvent,
	event: H3Event,
): Promise<void> {
	await dynamoDbDocumentClient.send(new TransactWriteCommand({
		TransactItems: [
			{
				Put: {
					TableName: tableName(event),
					Item: token,
					ConditionExpression: "attribute_not_exists(#id)",
					ExpressionAttributeNames: { "#id": "id" },
				},
			},
			{
				Put: {
					TableName: tableName(event),
					Item: audit,
					ConditionExpression: "attribute_not_exists(#id)",
					ExpressionAttributeNames: { "#id": "id" },
				},
			},
		],
	}));
}

export async function revokeResearchTokenRecord(
	id: string,
	audit: ResearchAuditEvent,
	event: H3Event,
	now: string,
): Promise<void> {
	try {
		await dynamoDbDocumentClient.send(new TransactWriteCommand({
			TransactItems: [
				{
					Update: {
						TableName: tableName(event),
						Key: { id },
						UpdateExpression: "SET #revokedAt = :now",
						ConditionExpression: "#recordType = :token AND attribute_not_exists(#revokedAt)",
						ExpressionAttributeNames: {
							"#recordType": "recordType",
							"#revokedAt": "revokedAt",
						},
						ExpressionAttributeValues: { ":token": "token", ":now": now },
					},
				},
				{
					Put: {
						TableName: tableName(event),
						Item: audit,
						ConditionExpression: "attribute_not_exists(#id)",
						ExpressionAttributeNames: { "#id": "id" },
					},
				},
			],
		}));
	} catch (error) {
		if (error instanceof Error &&
			(error.name === "ConditionalCheckFailedException" || error.name === "TransactionCanceledException")) {
			throw createError({ statusCode: 404, statusMessage: "Research token not found or already revoked." });
		}
		throw error;
	}
}

export async function consumeResearchRateLimit(
	tokenId: string,
	kind: "read" | "write",
	event: H3Event,
	now = Date.now(),
): Promise<void> {
	const window = Math.floor(now / 60_000);
	const limit = kind === "read" ? 60 : 10;
	try {
		await dynamoDbDocumentClient.send(new UpdateCommand({
			TableName: tableName(event),
			Key: { id: `rate:${tokenId}:${kind}:${window}` },
			UpdateExpression: "SET #recordType = :rate, #count = if_not_exists(#count, :zero) + :one, #expiresAt = :expiresAt",
			ConditionExpression: "attribute_not_exists(#id) OR #count < :limit",
			ExpressionAttributeNames: {
				"#id": "id",
				"#recordType": "recordType",
				"#count": "count",
				"#expiresAt": "expiresAt",
			},
			ExpressionAttributeValues: {
				":rate": "rate",
				":zero": 0,
				":one": 1,
				":limit": limit,
				":expiresAt": Math.floor(now / 1000) + 120,
			},
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 429, statusMessage: "Research integration rate limit exceeded." });
		}
		throw error;
	}
}

export async function writeResearchAudit(
	audit: ResearchAuditEvent,
	event: H3Event,
): Promise<void> {
	await dynamoDbDocumentClient.send(new PutCommand({
		TableName: tableName(event),
		Item: audit,
		ConditionExpression: "attribute_not_exists(#id)",
		ExpressionAttributeNames: { "#id": "id" },
	}));
}

export async function listResearchChurchesPage(
	limit: number,
	cursor: string | undefined,
	event: H3Event,
): Promise<{ items: Church[]; nextCursor: string | null }> {
	let exclusiveStartKey: Record<string, unknown> | undefined;
	if (cursor) {
		if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
			throw createError({ statusCode: 400, statusMessage: "Invalid pagination cursor." });
		}
		try {
			const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
				Object.keys(parsed).some((key) => key !== "id") ||
				typeof (parsed as Record<string, unknown>).id !== "string" ||
				((parsed as Record<string, unknown>).id as string).length > 128) {
				throw new Error("Invalid cursor");
			}
			exclusiveStartKey = parsed as Record<string, unknown>;
		} catch {
			throw createError({ statusCode: 400, statusMessage: "Invalid pagination cursor." });
		}
	}
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const result = await dynamoDbDocumentClient.send(new ScanCommand({
		TableName: dynamodbChurchesTable,
		Limit: limit,
		ExclusiveStartKey: exclusiveStartKey,
		ConsistentRead: true,
	}));
	return {
		items: result.Items as Church[] ?? [],
		nextCursor: result.LastEvaluatedKey
			? Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString("base64url")
			: null,
	};
}

export async function listChurchesForResearchDuplicateCheck(event: H3Event): Promise<ManagedChurch[]> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const result = await dynamoDbDocumentClient.send(new ScanCommand({
		TableName: dynamodbChurchesTable,
		Limit: 500,
		ConsistentRead: true,
	}));
	if (result.LastEvaluatedKey) {
		throw createError({ statusCode: 503, statusMessage: "Duplicate check exceeded its safe scan bound." });
	}
	return result.Items as ManagedChurch[] ?? [];
}

export async function transactResearchChurchWrite(
	church: ManagedChurch,
	expectedVersion: number | null,
	idempotency: ResearchIdempotencyRecord,
	audit: ResearchAuditEvent,
	event: H3Event,
	now: number,
	cleanupId?: string,
): Promise<void> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const idempotencyTable = tableName(event);
	const nowSeconds = Math.floor(now / 1000);
	const condition = expectedVersion === null
		? "attribute_not_exists(#id)"
		: "attribute_exists(#id) AND #management.#status = :draft AND #management.#version = :version";
	await dynamoDbDocumentClient.send(new TransactWriteCommand({
		TransactItems: [
			{
				Put: {
					TableName: dynamodbChurchesTable,
					Item: church,
					ConditionExpression: condition,
					ExpressionAttributeNames: expectedVersion === null
						? { "#id": "id" }
						: { "#id": "id", "#management": "management", "#status": "status", "#version": "version" },
					...(expectedVersion === null ? {} : {
						ExpressionAttributeValues: { ":draft": "draft", ":version": expectedVersion },
					}),
				},
			},
			{
				ConditionCheck: {
					TableName: idempotencyTable,
					Key: { id: `token:${idempotency.tokenId}` },
					ConditionExpression: "#recordType = :token AND attribute_not_exists(#revokedAt) AND #expiresAt > :now",
					ExpressionAttributeNames: {
						"#recordType": "recordType",
						"#revokedAt": "revokedAt",
						"#expiresAt": "expiresAt",
					},
					ExpressionAttributeValues: { ":token": "token", ":now": nowSeconds },
				},
			},
			{
				Put: {
					TableName: idempotencyTable,
					Item: idempotency,
					ConditionExpression: "attribute_not_exists(#id) OR #expiresAt <= :now",
					ExpressionAttributeNames: { "#id": "id", "#expiresAt": "expiresAt" },
					ExpressionAttributeValues: { ":now": nowSeconds },
				},
			},
			{
				Put: {
					TableName: idempotencyTable,
					Item: audit,
					ConditionExpression: "attribute_not_exists(#id)",
					ExpressionAttributeNames: { "#id": "id" },
				},
			},
			...(cleanupId ? [{
				Delete: {
					TableName: useRuntimeConfig(event).dynamodbMediaCleanupsTable,
					Key: { id: cleanupId },
					ConditionExpression: "#status = :pending",
					ExpressionAttributeNames: { "#status": "status" },
					ExpressionAttributeValues: { ":pending": "pending" },
				},
			}] : []),
		],
	}));
}

export async function getResearchIdempotencyRecord(
	id: string,
	event: H3Event,
): Promise<ResearchIdempotencyRecord | undefined> {
	return getResearchIntegrationRecord<ResearchIdempotencyRecord>(id, event);
}
