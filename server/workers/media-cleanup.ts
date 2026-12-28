import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
	DeleteCommand,
	GetCommand,
	ScanCommand,
	UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { MediaCleanupRecord } from "../utils/media-cleanup";
import { processMediaCleanupBatch } from "../utils/media-cleanup";

const region = process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1";
const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
const s3Client = new S3Client({ region });

function config() {
	const cleanupTable = process.env.NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE;
	const churchesTable = process.env.NUXT_DYNAMODB_CHURCHES_TABLE;
	const bucket = process.env.NUXT_MEDIA_BUCKET;
	if (!cleanupTable || !churchesTable || !bucket) {
		throw new Error("Media cleanup worker configuration is incomplete.");
	}
	return { cleanupTable, churchesTable, bucket };
}

async function listDue(now: number, limit: number): Promise<MediaCleanupRecord[]> {
	const { cleanupTable } = config();
	const records: MediaCleanupRecord[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const page = await documentClient.send(new ScanCommand({
			TableName: cleanupTable,
			ExclusiveStartKey: lastKey,
			FilterExpression: "#type = :type AND ((#status = :pending AND #next <= :now) OR (#status = :processing AND #lease <= :now))",
			ExpressionAttributeNames: {
				"#type": "recordType",
				"#status": "status",
				"#next": "nextAttemptAt",
				"#lease": "leaseUntil",
			},
			ExpressionAttributeValues: {
				":type": "media-cleanup",
				":pending": "pending",
				":processing": "processing",
				":now": now,
			},
		}));
		records.push(...(page.Items as MediaCleanupRecord[] ?? []));
		lastKey = page.LastEvaluatedKey;
	} while (lastKey && records.length < limit);
	return records.slice(0, limit);
}

async function claim(record: MediaCleanupRecord, now: number): Promise<MediaCleanupRecord | undefined> {
	const { cleanupTable } = config();
	const leaseUntil = now + 2 * 60_000;
	try {
		const response = await documentClient.send(new UpdateCommand({
			TableName: cleanupTable,
			Key: { id: record.id },
			UpdateExpression: "SET #status = :processing, #lease = :lease, #attempts = if_not_exists(#attempts, :zero) + :one",
			ConditionExpression: "(#status = :pending AND #next <= :now) OR (#status = :processing AND #lease <= :now)",
			ExpressionAttributeNames: {
				"#status": "status",
				"#next": "nextAttemptAt",
				"#lease": "leaseUntil",
				"#attempts": "attempts",
			},
			ExpressionAttributeValues: {
				":pending": "pending",
				":processing": "processing",
				":lease": leaseUntil,
				":now": now,
				":zero": 0,
				":one": 1,
			},
			ReturnValues: "ALL_NEW",
		}));
		return response.Attributes as MediaCleanupRecord | undefined;
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") return undefined;
		throw error;
	}
}

async function isReferenced(keys: string[]): Promise<boolean> {
	const { churchesTable } = config();
	const keySet = new Set(keys);
	let lastKey: Record<string, unknown> | undefined;
	do {
		const page = await documentClient.send(new ScanCommand({
			TableName: churchesTable,
			ExclusiveStartKey: lastKey,
			ProjectionExpression: "#id, #mediaKey, #management.#photos",
			ExpressionAttributeNames: {
				"#id": "id",
				"#mediaKey": "mediaKey",
				"#management": "management",
				"#photos": "photos",
			},
		}));
		for (const item of page.Items ?? []) {
			if (typeof item.mediaKey === "string" && keySet.has(item.mediaKey)) return true;
			const photos = item.management && typeof item.management === "object"
				? (item.management as Record<string, unknown>).photos
				: undefined;
			if (Array.isArray(photos) && photos.some((photo) => photo && typeof photo === "object" &&
				[keySet.has(String((photo as Record<string, unknown>).originalKey)),
					keySet.has(String((photo as Record<string, unknown>).thumbnailKey))].some(Boolean))) return true;
		}
		lastKey = page.LastEvaluatedKey;
	} while (lastKey);
	return false;
}

async function removeObject(key: string): Promise<void> {
	const { bucket } = config();
	await s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

async function complete(record: MediaCleanupRecord): Promise<void> {
	const { cleanupTable } = config();
	await documentClient.send(new DeleteCommand({
		TableName: cleanupTable,
		Key: { id: record.id },
		ConditionExpression: "#status = :processing AND #lease = :lease",
		ExpressionAttributeNames: { "#status": "status", "#lease": "leaseUntil" },
		ExpressionAttributeValues: { ":processing": "processing", ":lease": record.leaseUntil },
	}));
}

async function defer(record: MediaCleanupRecord, nextAttemptAt: number): Promise<void> {
	const { cleanupTable } = config();
	await documentClient.send(new UpdateCommand({
		TableName: cleanupTable,
		Key: { id: record.id },
		UpdateExpression: "SET #status = :pending, #next = :next, #lastError = :error REMOVE #lease",
		ConditionExpression: "#status = :processing AND #lease = :lease",
		ExpressionAttributeNames: {
			"#status": "status", "#next": "nextAttemptAt", "#lastError": "lastError", "#lease": "leaseUntil",
		},
		ExpressionAttributeValues: {
			":pending": "pending", ":processing": "processing", ":next": nextAttemptAt,
			":error": "cleanup_failed", ":lease": record.leaseUntil,
		},
	}));
}

async function block(record: MediaCleanupRecord): Promise<void> {
	const { cleanupTable } = config();
	await documentClient.send(new UpdateCommand({
		TableName: cleanupTable,
		Key: { id: record.id },
		UpdateExpression: "SET #status = :blocked, #lastError = :error REMOVE #lease",
		ConditionExpression: "#status = :processing AND #lease = :lease",
		ExpressionAttributeNames: {
			"#status": "status", "#lastError": "lastError", "#lease": "leaseUntil",
		},
		ExpressionAttributeValues: {
			":processing": "processing", ":blocked": "blocked", ":error": "referenced_media",
			":lease": record.leaseUntil,
		},
	}));
}

export async function handler(): Promise<{ completed: number; deferred: number; blocked: number }> {
	const configValue = config();
	void configValue;
	return processMediaCleanupBatch({ listDue, claim, isReferenced, removeObject, complete, defer, block });
}

export const mediaCleanupWorker = {
	listDue,
	claim,
	isReferenced,
	removeObject,
	complete,
	defer,
	block,
};
