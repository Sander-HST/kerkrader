import { GetCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { createError } from "h3";
import type { H3Event } from "h3";
import type { ChurchMediaObjectKey, ChurchResearchMetadata, Coordinates } from "../../app/game/models";
import { dynamoDbDocumentClient } from "../utils/dynamodb";
import { findChurchDuplicateFlags } from "../utils/church-management";

export type ChurchDuplicateKind =
	"exact-osm" | "exact-wikidata" | "exact-rijksmonument" | "nearby" | "name";

export type ChurchDuplicateFlag = {
	kind: ChurchDuplicateKind;
	churchIds: string[];
	normalizedId?: string;
};

export type ChurchDuplicateScanStatus = "available" | "unavailable";

export type ChurchDuplicateResult = {
	flags: ChurchDuplicateFlag[];
	status: ChurchDuplicateScanStatus;
};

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

export type ChurchStatus = "draft" | "available" | "archived";

export type ChurchPhotoMetadata = {
	id: string;
	originalKey: `media/churches/${string}/original.webp`;
	thumbnailKey: `media/churches/${string}/thumbnail.webp`;
	source: string;
	creator: string;
	license: string;
	attribution: string;
	description: string;
	imageUrl?: string;
	licenseUrl?: string;
	reviewStatus?: "pending" | "approved" | "rejected";
};

export type ChurchManagementRecord = {
	status: ChurchStatus;
	place: string;
	country: string;
	address: string;
	difficulty: number | null;
	tags: string[];
	photos: ChurchPhotoMetadata[];
	primaryPhotoId: string | null;
	version: number;
	legacy?: boolean;
	research?: ChurchResearchMetadata;
};

export type ManagedChurch = Church & {
	management: ChurchManagementRecord;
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

export async function listChurches(event: H3Event): Promise<Church[]> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const churches: Church[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: dynamodbChurchesTable,
			ExclusiveStartKey: lastKey,
			ConsistentRead: true,
		}));
		churches.push(...(result.Items as Church[] ?? []));
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return churches;
}

export async function createChurch(church: ManagedChurch, event: H3Event): Promise<ChurchDuplicateResult> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	try {
		await dynamoDbDocumentClient.send(new PutCommand({
			TableName: dynamodbChurchesTable,
			Item: church,
			ConditionExpression: "attribute_not_exists(id)",
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "Church ID already exists." });
		}
		throw error;
	}
	try {
		const candidates = await listChurches(event);
		return { flags: findChurchDuplicateFlags(church, candidates), status: "available" };
	} catch {
		return { flags: [], status: "unavailable" };
	}
}

export async function updateChurch(church: ManagedChurch, expectedVersion: number, event: H3Event): Promise<ChurchDuplicateResult> {
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	try {
		await dynamoDbDocumentClient.send(new PutCommand({
			TableName: dynamodbChurchesTable,
			Item: church,
			ConditionExpression: "attribute_exists(id) AND (attribute_not_exists(#management.#version) OR #management.#version = :version)",
			ExpressionAttributeNames: { "#management": "management", "#version": "version" },
			ExpressionAttributeValues: { ":version": expectedVersion },
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "Church changed; refresh and try again." });
		}
		throw error;
	}
	try {
		const candidates = await listChurches(event);
		return { flags: findChurchDuplicateFlags(church, candidates), status: "available" };
	} catch {
		return { flags: [], status: "unavailable" };
	}
}
