import { GetCommand, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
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
	challengeDate?: string;
	status: "draft" | "published";
	version: number;
	rounds: ChallengeRoundDraft[];
	source?: "manual" | "automatic";
	createdAt: string;
	updatedAt: string;
	publishedAt?: string;
	publishedSnapshot?: PublishedChallengeRound[];
}

function tableName(event: H3Event): string {
	return useRuntimeConfig(event).dynamodbChallengesTable;
}

function automaticChallengeId(date: string): string {
	return `${date}#automatic`;
}

function normalizeAutomaticChallenge(challenge: DailyChallengeRecord): DailyChallengeRecord {
	if (!challenge.id.endsWith("#automatic")) return challenge;
	return {
		...challenge,
		id: challenge.challengeDate ?? challenge.id.slice(0, -"#automatic".length),
	};
}

function winningChallenges(challenges: DailyChallengeRecord[]): DailyChallengeRecord[] {
	const winners = new Map<string, DailyChallengeRecord>();
	for (const stored of challenges) {
		const challenge = normalizeAutomaticChallenge(stored);
		const existing = winners.get(challenge.id);
		if (!existing || (challenge.status === "published" && existing.status !== "published") ||
			(challenge.status === "published" && existing.status === "published" && stored.id === challenge.id)) {
			winners.set(challenge.id, challenge);
		}
	}
	return [...winners.values()];
}

function transactionCancellationCodes(error: unknown): string[] {
	if (!error || typeof error !== "object") return [];
	const failure = error as {
		CancellationReasons?: Array<{ Code?: string }>;
		cancellationReasons?: Array<{ Code?: string }>;
	};
	const reasons = failure.CancellationReasons ?? failure.cancellationReasons;
	return Array.isArray(reasons)
		? reasons.flatMap((reason) => typeof reason?.Code === "string" ? [reason.Code] : [])
		: [];
}

function hasExpectedConditionConflict(error: unknown): boolean {
	return transactionCancellationCodes(error).includes("ConditionalCheckFailed");
}

function hasTransactionConflict(error: unknown): boolean {
	return transactionCancellationCodes(error).includes("TransactionConflict");
}

function hasStorageCancellation(error: unknown): boolean {
	return transactionCancellationCodes(error).some((code) =>
		code === "ProvisionedThroughputExceeded" ||
		code === "ThrottlingError" ||
		code === "ItemCollectionSizeLimitExceeded",
	);
}

function hasUnexpectedCancellation(error: unknown): boolean {
	const known = new Set([
		"None",
		"ConditionalCheckFailed",
		"TransactionConflict",
		"ProvisionedThroughputExceeded",
		"ThrottlingError",
		"ItemCollectionSizeLimitExceeded",
	]);
	return transactionCancellationCodes(error).some((code) => !known.has(code));
}

function unavailablePublicationError(): Error {
	return createError({
		statusCode: 503,
		statusMessage: "De uitdaging voor vandaag kan tijdelijk niet worden klaargezet.",
	});
}

export async function getChallenge(date: string, event: H3Event): Promise<DailyChallengeRecord | undefined> {
	const table = tableName(event);
	const [dateResult, automaticResult] = await Promise.all([
		dynamoDbDocumentClient.send(new GetCommand({
			TableName: table,
			Key: { id: date },
			ConsistentRead: true,
		})),
		dynamoDbDocumentClient.send(new GetCommand({
			TableName: table,
			Key: { id: automaticChallengeId(date) },
			ConsistentRead: true,
		})),
	]);
	const challenge = dateResult.Item as DailyChallengeRecord | undefined;
	const automatic = automaticResult.Item as DailyChallengeRecord | undefined;
	if (challenge?.status === "published") return challenge;
	if (automatic?.status === "published") return normalizeAutomaticChallenge(automatic);
	if (challenge?.status === "draft") {
		// Close the race where the automatic transaction commits after the
		// parallel reads but before the draft is selected.
		const latestAutomatic = await dynamoDbDocumentClient.send(new GetCommand({
			TableName: table,
			Key: { id: automaticChallengeId(date) },
			ConsistentRead: true,
		}));
		if ((latestAutomatic.Item as DailyChallengeRecord | undefined)?.status === "published") {
			return normalizeAutomaticChallenge(latestAutomatic.Item as DailyChallengeRecord);
		}
	}
	return challenge;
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
	return winningChallenges(challenges);
}

export async function listChallenges(event: H3Event): Promise<DailyChallengeRecord[]> {
	const challenges: DailyChallengeRecord[] = [];
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: tableName(event),
			ConsistentRead: true,
			ExclusiveStartKey: lastKey,
		}));
		challenges.push(...(result.Items as DailyChallengeRecord[] ?? []));
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return winningChallenges(challenges);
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
		source: "manual",
		version,
		updatedAt: new Date().toISOString(),
	};
	try {
		await dynamoDbDocumentClient.send(new TransactWriteCommand({
			TransactItems: [
				{
					ConditionCheck: {
						TableName: tableName(event),
						Key: { id: automaticChallengeId(challenge.id) },
						ConditionExpression: "attribute_not_exists(id)",
					},
				},
				{
					Put: {
						TableName: tableName(event),
						Item: item,
						ConditionExpression: expectedVersion === null
							? "attribute_not_exists(id)"
							: "attribute_exists(id) AND #status = :draft AND #version = :version",
						...(expectedVersion === null ? {} : {
							ExpressionAttributeNames: { "#status": "status", "#version": "version" },
							ExpressionAttributeValues: { ":draft": "draft", ":version": expectedVersion },
						}),
					},
				},
			],
		}));
	} catch (error) {
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "De uitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
		}
		if (error instanceof Error && error.name === "TransactionCanceledException") {
			if (hasUnexpectedCancellation(error) || hasStorageCancellation(error)) throw error;
			const current = await getChallenge(challenge.id, event);
			const changed = expectedVersion === null
				? current !== undefined
				: !current || current.status !== "draft" || current.version !== expectedVersion;
			if (hasExpectedConditionConflict(error) || hasTransactionConflict(error) || changed) {
				throw createError({ statusCode: 409, statusMessage: "De uitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
			}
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
		source: challenge.source === "automatic" ? "automatic" : "manual",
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
					ConditionCheck: {
						TableName: tableName(event),
						Key: { id: automaticChallengeId(challenge.id) },
						ConditionExpression: "attribute_not_exists(id)",
					},
				},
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
		if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
		}
		if (error instanceof Error && error.name === "TransactionCanceledException") {
			if (hasUnexpectedCancellation(error) || hasStorageCancellation(error)) throw error;
			const current = await getChallenge(challenge.id, event);
			if (hasExpectedConditionConflict(error) || hasTransactionConflict(error) ||
				!current || current.status !== "draft" || current.version !== expectedVersion) {
				throw createError({ statusCode: 409, statusMessage: "De conceptuitdaging is gewijzigd of al gepubliceerd. Vernieuw de pagina." });
			}
		}
		throw error;
	}
	return item;
}

export async function publishAutomaticChallenge(
	date: string,
	rounds: ChallengeRoundDraft[],
	publishedSnapshot: PublishedChallengeRound[],
	event: H3Event,
): Promise<DailyChallengeRecord> {
	const now = new Date().toISOString();
	const item: DailyChallengeRecord = {
		id: automaticChallengeId(date),
		challengeDate: date,
		status: "published",
		source: "automatic",
		version: 1,
		rounds,
		createdAt: now,
		updatedAt: now,
		publishedAt: now,
		publishedSnapshot,
	};
	const { dynamodbChurchesTable } = useRuntimeConfig(event);
	const transaction = new TransactWriteCommand({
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
				ConditionCheck: {
					TableName: tableName(event),
					Key: { id: date },
					ConditionExpression: "attribute_not_exists(id) OR #status = :draft",
					ExpressionAttributeNames: { "#status": "status" },
					ExpressionAttributeValues: { ":draft": "draft" },
				},
			},
			{
				Put: {
					TableName: tableName(event),
					Item: item,
					ConditionExpression: "attribute_not_exists(id)",
				},
			},
		],
	});

	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			await dynamoDbDocumentClient.send(transaction);
			return normalizeAutomaticChallenge(item);
		} catch (error) {
			if (!(error instanceof Error) || error.name !== "TransactionCanceledException") throw error;
			if (hasUnexpectedCancellation(error)) throw error;
			const codes = transactionCancellationCodes(error);
			const winner = await getChallenge(date, event);
			if (winner?.status === "published") return winner;
			if (hasStorageCancellation(error)) throw unavailablePublicationError();
			if (hasExpectedConditionConflict(error)) throw unavailablePublicationError();
			if (!hasTransactionConflict(error) && codes.length > 0) throw error;
			if (attempt < 2) {
				await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
				continue;
			}
			if (hasTransactionConflict(error)) throw unavailablePublicationError();
			throw error;
		}
	}
	throw unavailablePublicationError();
}

export async function getPublishedChallengeUsage(event: H3Event): Promise<Map<string, { count: number; lastDate: string | null }>> {
	const usage = new Map<string, { count: number; lastDate: string | null }>();
	let lastKey: Record<string, unknown> | undefined;
	do {
		const result = await dynamoDbDocumentClient.send(new ScanCommand({
			TableName: tableName(event),
			FilterExpression: "#status = :published",
			ExpressionAttributeValues: { ":published": "published" },
			ProjectionExpression: "#id, #date, #status, rounds",
			ExpressionAttributeNames: { "#id": "id", "#date": "challengeDate", "#status": "status" },
			ConsistentRead: true,
			ExclusiveStartKey: lastKey,
		}));
		for (const challenge of result.Items as DailyChallengeRecord[] ?? []) {
			const date = challenge.challengeDate ?? challenge.id;
			for (const round of challenge.rounds) {
				if (!round.churchId) continue;
				const current = usage.get(round.churchId) ?? { count: 0, lastDate: null };
				current.count += 1;
				if (current.lastDate === null || date > current.lastDate) current.lastDate = date;
				usage.set(round.churchId, current);
			}
		}
		lastKey = result.LastEvaluatedKey;
	} while (lastKey);
	return usage;
}
