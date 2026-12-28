import { createError } from "h3";
import type { H3Event } from "h3";
import type { ChurchResearchMetadata } from "../../app/game/models";
import {
	buildManagedChurch,
	findChurchDuplicateFlags,
	parseChurchInput,
	toChurchAdminView,
} from "./church-management";
import type { ResearchPrincipal } from "./research-integration";
import {
	getIdempotentResult,
	hashResearchPayload,
	makeResearchIdempotencyRecord,
	requireIdempotencyKey,
} from "./research-integration";
import {
	getChurchById,
	type Church,
	type ManagedChurch,
} from "../repositories/churches";
import {
	getResearchIntegrationRecord,
	listChurchesForResearchDuplicateCheck,
	transactResearchChurchWrite,
	type ResearchAuditEvent,
} from "../repositories/research-integrations";

type AuditFactory = (target?: string | null, statusCode?: number) => ResearchAuditEvent;
type WriteResult = {
	result: ReturnType<typeof toResearchChurchView>;
	auditRecorded: boolean;
	target: string;
};

const CHURCH_FIELDS = [
	"name", "place", "country", "address", "coordinates", "clue",
	"historicalDescription", "difficulty", "tags",
] as const;
const PATCHABLE_FIELDS: ReadonlySet<string> = new Set(CHURCH_FIELDS);

function assertBodyFields(body: Record<string, unknown>, allowed: Set<string>): void {
	if (Object.keys(body).some((key) => !allowed.has(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected research integration fields." });
	}
}

function validateChurchId(id: string): void {
	if (!/^[\w-]{1,128}$/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid church ID." });
	}
}

function boundedDuplicateFlags(church: ManagedChurch, candidates: ManagedChurch[]) {
	return findChurchDuplicateFlags(church, candidates).map((flag) => ({
		...flag,
		churchIds: flag.churchIds.slice(0, 20),
	}));
}

function rejectExactDuplicateIdentifiers(flags: ReturnType<typeof boundedDuplicateFlags>): void {
	const exact = flags.filter((flag) => flag.kind.startsWith("exact-"));
	if (exact.length) {
		throw createError({
			statusCode: 409,
			statusMessage: "Exact research identifier already exists; review the duplicate before retrying.",
			data: { duplicateFlags: exact },
		});
	}
}

export function toResearchChurchView(church: Church) {
	const view = toChurchAdminView(church);
	return {
		id: church.id,
		name: view.name,
		place: view.place,
		country: view.country,
		address: view.address,
		coordinates: view.coordinates,
		clue: view.clue,
		historicalDescription: view.historicalDescription,
		difficulty: view.difficulty,
		tags: view.tags,
		status: view.status,
		version: view.version,
		research: view.research,
	};
}

function replayStoredResult<T>(value: T | undefined): value is T {
	return value !== undefined;
}

async function tryReplay(
	principal: ResearchPrincipal,
	idempotencyKey: string,
	requestHash: string,
	event: H3Event,
) {
	return getIdempotentResult<ReturnType<typeof toResearchChurchView>>(
		principal.id,
		idempotencyKey,
		requestHash,
		event,
	);
}

async function commitDraft(
	church: ManagedChurch,
	duplicateFlags: ReturnType<typeof boundedDuplicateFlags>,
	expectedVersion: number | null,
	principal: ResearchPrincipal,
	key: string,
	requestHash: string,
	audit: AuditFactory,
	event: H3Event,
): Promise<WriteResult> {
	const result = { ...toResearchChurchView(church), duplicateFlags };
	const now = Date.now();
	try {
		await transactResearchChurchWrite(
			church,
			expectedVersion,
			makeResearchIdempotencyRecord(principal.id, key, requestHash, result, now),
			audit(church.id, expectedVersion === null ? 201 : 200),
			event,
			now,
		);
		return { result, auditRecorded: true, target: church.id };
	} catch (error) {
		const name = error && typeof error === "object" && "name" in error
			? String(error.name)
			: "";
		try {
			let replay = await tryReplay(principal, key, requestHash, event);
			for (let attempt = 0; replay === undefined &&
				name === "TransactionCanceledException" && attempt < 2; attempt += 1) {
				await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
				replay = await tryReplay(principal, key, requestHash, event);
			}
			if (replayStoredResult(replay)) return { result: replay, auditRecorded: false, target: church.id };
		} catch (replayError) {
			if (replayError && typeof replayError === "object" &&
				"statusCode" in replayError && replayError.statusCode === 409) {
				throw replayError;
			}
			throw createError({ statusCode: 503, statusMessage: "Research write could not be confirmed." });
		}
		if (name === "ConditionalCheckFailedException" || name === "TransactionCanceledException") {
			let token: Record<string, unknown> | undefined;
			try {
				token = await getResearchIntegrationRecord(`token:${principal.id}`, event);
			} catch {
				throw createError({ statusCode: 503, statusMessage: "Research write could not be confirmed." });
			}
			if (!token || token.revokedAt ||
				typeof token.expiresAt !== "number" || token.expiresAt <= Math.floor(Date.now() / 1000)) {
				throw createError({ statusCode: 401, statusMessage: "Invalid research service credentials." });
			}
		}
		if (name === "ConditionalCheckFailedException") {
			throw createError({ statusCode: 409, statusMessage: "Draft changed or request conflicted; refresh and retry with a new idempotencyKey." });
		}
		if (name === "TransactionCanceledException") {
			let current: ManagedChurch | undefined;
			try {
				current = await getChurchById(church.id, event) as ManagedChurch | undefined;
			} catch {
				throw createError({ statusCode: 503, statusMessage: "Research write could not be confirmed." });
			}
			if (expectedVersion === null ? current !== undefined
				: !current || current.management?.status !== "draft" || current.management?.version !== expectedVersion) {
				throw createError({ statusCode: 409, statusMessage: "Draft changed or request conflicted; refresh and retry with a new idempotencyKey." });
			}
		}
		throw createError({ statusCode: 503, statusMessage: "Research write could not be completed." });
	}
}

export async function createResearchDraft(
	body: Record<string, unknown>,
	principal: ResearchPrincipal,
	audit: AuditFactory,
	event: H3Event,
): Promise<WriteResult> {
	assertBodyFields(body, new Set([...CHURCH_FIELDS, "idempotencyKey"]));
	const key = requireIdempotencyKey(body.idempotencyKey);
	const inputRecord: Record<string, unknown> = {
		name: body.name,
		place: body.place,
		country: body.country,
		address: body.address ?? "",
		coordinates: body.coordinates,
		clue: body.clue,
		historicalDescription: body.historicalDescription,
		difficulty: body.difficulty === undefined ? null : body.difficulty,
		tags: body.tags === undefined ? [] : body.tags,
		status: "draft",
	};
	const input = parseChurchInput(inputRecord);
	const requestHash = hashResearchPayload(input);
	const replay = await tryReplay(principal, key, requestHash, event);
	if (replayStoredResult(replay)) return { result: replay, auditRecorded: false, target: replay.id };

	const church = buildManagedChurch(input);
	const candidates = await listChurchesForResearchDuplicateCheck(event);
	const flags = boundedDuplicateFlags(church, candidates);
	rejectExactDuplicateIdentifiers(flags);
	return commitDraft(church, flags, null, principal, key, requestHash, audit, event);
}

export async function updateResearchDraft(
	id: string,
	body: Record<string, unknown>,
	principal: ResearchPrincipal,
	audit: AuditFactory,
	event: H3Event,
): Promise<WriteResult> {
	validateChurchId(id);
	assertBodyFields(body, new Set([...PATCHABLE_FIELDS, "version", "idempotencyKey"]));
	if (!Object.keys(body).some((key) => PATCHABLE_FIELDS.has(key))) {
		throw createError({ statusCode: 400, statusMessage: "At least one draft field is required." });
	}
	const key = requireIdempotencyKey(body.idempotencyKey);
	const version = body.version;
	if (!Number.isInteger(version) || (version as number) < 1) {
		throw createError({ statusCode: 400, statusMessage: "A valid draft version is required." });
	}
	const requestHash = hashResearchPayload({
		action: "update-draft",
		id,
		version,
		fields: Object.fromEntries([...PATCHABLE_FIELDS]
			.filter((field) => Object.hasOwn(body, field))
			.map((field) => [field, body[field]])),
	});
	const replay = await tryReplay(principal, key, requestHash, event);
	if (replayStoredResult(replay)) return { result: replay, auditRecorded: false, target: id };
	const existing = await getChurchById(id, event) as ManagedChurch | undefined;
	if (!existing || existing.management?.status !== "draft") {
		throw createError({ statusCode: 404, statusMessage: "Draft church not found." });
	}
	if (existing.management.version !== version) {
		throw createError({ statusCode: 409, statusMessage: "Draft changed; refresh before retrying." });
	}
	const current = toChurchAdminView(existing);
	const update = Object.fromEntries([...PATCHABLE_FIELDS]
		.filter((field) => Object.hasOwn(body, field))
		.map((field) => [field, body[field]]));
	const input = parseChurchInput({
		name: current.name,
		place: current.place,
		country: current.country,
		address: current.address,
		coordinates: current.coordinates,
		clue: current.clue,
		historicalDescription: current.historicalDescription,
		difficulty: current.difficulty,
		tags: current.tags,
		status: "draft",
		version,
		...update,
	}, existing);
	const church = buildManagedChurch(input, existing);
	const candidates = await listChurchesForResearchDuplicateCheck(event);
	const flags = boundedDuplicateFlags(church, candidates);
	rejectExactDuplicateIdentifiers(flags);
	return commitDraft(church, flags, version as number, principal, key, requestHash, audit, event);
}

export async function updateResearchMetadata(
	id: string,
	body: Record<string, unknown>,
	principal: ResearchPrincipal,
	audit: AuditFactory,
	event: H3Event,
): Promise<WriteResult> {
	validateChurchId(id);
	assertBodyFields(body, new Set(["version", "idempotencyKey", "research"]));
	const key = requireIdempotencyKey(body.idempotencyKey);
	const version = body.version;
	if (!Number.isInteger(version) || (version as number) < 1) {
		throw createError({ statusCode: 400, statusMessage: "A valid draft version is required." });
	}
	const research = body.research as ChurchResearchMetadata;
	const requestHash = hashResearchPayload({ action: "attach-research", id, version, research });
	const replay = await tryReplay(principal, key, requestHash, event);
	if (replayStoredResult(replay)) return { result: replay, auditRecorded: false, target: id };
	const existing = await getChurchById(id, event) as ManagedChurch | undefined;
	if (!existing || existing.management?.status !== "draft") {
		throw createError({ statusCode: 404, statusMessage: "Draft church not found." });
	}
	if (existing.management.version !== version) {
		throw createError({ statusCode: 409, statusMessage: "Draft changed; refresh before retrying." });
	}
	const current = toChurchAdminView(existing);
	const input = parseChurchInput({
		name: current.name,
		place: current.place,
		country: current.country,
		address: current.address,
		coordinates: current.coordinates,
		clue: current.clue,
		historicalDescription: current.historicalDescription,
		difficulty: current.difficulty,
		tags: current.tags,
		status: "draft",
		version,
		research: body.research,
	}, existing);
	const church = buildManagedChurch(input, existing);
	const candidates = await listChurchesForResearchDuplicateCheck(event);
	const flags = boundedDuplicateFlags(church, candidates);
	rejectExactDuplicateIdentifiers(flags);
	return commitDraft(church, flags, version as number, principal, key, requestHash, audit, event);
}

export async function getResearchChurch(id: string, event: H3Event): Promise<Church> {
	validateChurchId(id);
	const church = await getChurchById(id, event);
	if (!church) {
		throw createError({ statusCode: 404, statusMessage: "Church not found." });
	}
	return church;
}

export function researchSearchParameters(value: unknown): {
	search: string;
	limit: number;
	cursor?: string;
} {
	const query = value && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown>
		: {};
	if (Object.keys(query).some((key) => !["search", "limit", "cursor"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unsupported search parameters." });
	}
	const search = query.search === undefined ? "" : query.search;
	const limitValue = query.limit === undefined ? "20" : query.limit;
	const cursorValue = query.cursor;
	if (typeof search !== "string" || search.trim().length > 120 ||
		typeof limitValue !== "string" || !/^[1-9][0-9]?$/.test(limitValue) ||
		Number(limitValue) > 50 ||
		(cursorValue !== undefined && typeof cursorValue !== "string")) {
		throw createError({ statusCode: 400, statusMessage: "Invalid search parameters." });
	}
	return {
		search: search.trim().toLocaleLowerCase("nl"),
		limit: Number(limitValue),
		...(typeof cursorValue === "string" ? { cursor: cursorValue } : {}),
	};
}

export function filterResearchSearchPage(churches: Church[], search: string): Church[] {
	if (!search) return churches;
	return churches.filter((church) => {
		const view = toChurchAdminView(church);
		return [view.name, view.place, view.country, view.address]
			.some((field) => field.toLocaleLowerCase("nl").includes(search));
	});
}

export function getTokenIdFromRecord(record: Record<string, unknown>): string {
	const id = record.id;
	return typeof id === "string" && id.startsWith("token:") ? id.slice("token:".length) : "";
}

export async function readResearchTokenOwner(id: string, event: H3Event): Promise<Record<string, unknown> | undefined> {
	return getResearchIntegrationRecord<Record<string, unknown>>(`token:${id}`, event);
}
