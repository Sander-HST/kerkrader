import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
	createError,
	getMethod,
	getRequestHeader,
	setResponseHeader,
} from "h3";
import type { H3Event } from "h3";
import {
	consumeResearchRateLimit,
	getResearchIdempotencyRecord,
	getResearchIntegrationRecord,
	writeResearchAudit,
	type ResearchAuditEvent,
	type ResearchIdempotencyRecord,
} from "../repositories/research-integrations";
import { loadResearchPepper } from "./research-secrets";

export const RESEARCH_SCOPES = [
	"churches:read",
	"churches:create-draft",
	"churches:update-draft",
	"research:write",
	"media:import",
] as const;

export type ResearchScope = typeof RESEARCH_SCOPES[number];
export type ResearchPrincipal = { id: string; scopes: ResearchScope[] };
type ResearchOperationResult<T> = {
	result: T;
	auditRecorded?: boolean;
	target?: string | null;
};

let failureAuditWindow = -1;
let failureAuditCount = 0;
const MAX_UNAUTHENTICATED_FAILURE_AUDITS_PER_MINUTE = 20;
let throttledAuditWindow = -1;
const throttledAuditServicesAndActions = new Set<string>();
let throttledAuditCapacityLogged = false;
let admissionWindow = -1;
let admissionCount = 0;
const MAX_TOKEN_LOOKUPS_PER_MINUTE = 300;

async function config(event: H3Event) {
	const runtime = useRuntimeConfig(event);
	const table = runtime.dynamodbResearchIntegrationsTable;
	if (typeof table !== "string" || !table.trim()) {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
	const secretId = process.env.NUXT_RESEARCH_SECRET_ID;
	if (secretId) return { table, pepper: await loadResearchPepper(secretId) };
	const pepper = runtime.researchTokenPepper;
	if (process.env.NODE_ENV === "production" ||
		typeof pepper !== "string" || pepper.replace(/\s/g, "").length < 32 ||
		pepper !== process.env.NUXT_RESEARCH_TOKEN_PEPPER) {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
	return { table, pepper };
}

function assertTransport(event: H3Event): void {
	const appURL = String(useRuntimeConfig(event).appURL ?? "");
	let origin: URL;
	try {
		origin = new URL(appURL);
	} catch {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
	if (process.env.NODE_ENV === "production") {
		if (origin.protocol !== "https:") {
			throw createError({ statusCode: 503, statusMessage: "Research integration requires an HTTPS production origin." });
		}
		const request = event.node.req as typeof event.node.req & {
			__unenv__?: {
				functionName?: unknown;
				awsRequestId?: unknown;
				getRemainingTimeInMillis?: unknown;
			};
		};
		const lambdaContext = request.__unenv__;
		if (process.env.AWS_LAMBDA_FUNCTION_NAME || lambdaContext !== undefined) {
			if (process.env.NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS !== "aws-api-gateway" ||
				!process.env.AWS_LAMBDA_FUNCTION_NAME ||
				lambdaContext?.functionName !== process.env.AWS_LAMBDA_FUNCTION_NAME ||
				typeof lambdaContext.awsRequestId !== "string" ||
				!lambdaContext.awsRequestId ||
				typeof lambdaContext.getRemainingTimeInMillis !== "function") {
				throw createError({ statusCode: 503, statusMessage: "Research integration requires verified API Gateway/Lambda ingress readiness." });
			}
			return;
		}
		const socket = event.node.req.socket as { encrypted?: boolean } | undefined;
		if (socket?.encrypted !== true) {
			throw createError({ statusCode: 503, statusMessage: "Research integration requires a trusted HTTPS transport." });
		}
		return;
	}
	if (origin.protocol !== "https:" &&
		!(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
}

function auditEvent(
	serviceId: string | null,
	action: string,
	target: string | null,
	outcome: "success" | "failure",
	statusCode: number,
	now = Date.now(),
): ResearchAuditEvent {
	return {
		id: `audit:${now}:${randomUUID()}`,
		recordType: "audit",
		serviceId,
		action,
		target: target && target.length <= 128 ? target : null,
		at: new Date(now).toISOString(),
		outcome,
		statusCode,
		expiresAt: Math.floor(now / 1000) + 365 * 24 * 60 * 60,
	};
}

function safeStatusCode(error: unknown): number {
	if (error && typeof error === "object" &&
		"statusCode" in error && typeof error.statusCode === "number" &&
		error.statusCode >= 400 && error.statusCode <= 599) {
		return error.statusCode;
	}
	return 500;
}

async function recordAuditOrLog(event: H3Event, audit: ResearchAuditEvent): Promise<boolean> {
	try {
		await writeResearchAudit(audit, event);
		return true;
	} catch {
		console.error(JSON.stringify({
			event: "research_integration_audit_write_failed",
			action: audit.action,
			outcome: audit.outcome,
			statusCode: audit.statusCode,
		}));
		return false;
	}
}

function tokenDigest(secret: string, pepper: string): string {
	return createHmac("sha256", pepper).update(secret, "utf8").digest("hex");
}

export function hashResearchPayload(value: unknown): string {
	const canonical = (current: unknown): unknown => {
		if (Array.isArray(current)) return current.map(canonical);
		if (current && typeof current === "object") {
			return Object.fromEntries(Object.entries(current)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([key, nested]) => [key, canonical(nested)]));
		}
		return current;
	};
	return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

export function requireIdempotencyKey(value: unknown): string {
	if (typeof value !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(value)) {
		throw createError({ statusCode: 400, statusMessage: "A valid idempotencyKey is required." });
	}
	return value;
}

export function researchIdempotencyId(tokenId: string, key: string): string {
	const keyHash = createHash("sha256").update(key).digest("hex");
	return `idempotency:${tokenId}:${keyHash}`;
}

export async function getIdempotentResult<T>(
	tokenId: string,
	key: string,
	requestHash: string,
	event: H3Event,
	now = Date.now(),
	legacyRequestHash?: string,
): Promise<T | undefined> {
	const id = researchIdempotencyId(tokenId, key);
	const record = await getResearchIdempotencyRecord(id, event);
	if (!record || record.expiresAt <= Math.floor(now / 1000)) return undefined;
	if (record.requestHash !== requestHash && (!legacyRequestHash || record.requestHash !== legacyRequestHash)) {
		throw createError({ statusCode: 409, statusMessage: "Idempotency key was already used for a different request." });
	}
	return record.response as T;
}

export function makeResearchIdempotencyRecord(
	tokenId: string,
	key: string,
	requestHash: string,
	response: unknown,
	now = Date.now(),
): ResearchIdempotencyRecord {
	return {
		id: researchIdempotencyId(tokenId, key),
		recordType: "idempotency",
		tokenId,
		requestHash,
		response,
		expiresAt: Math.floor(now / 1000) + 24 * 60 * 60,
	};
}

export async function readBoundedJsonBody(event: H3Event, maxBytes = 32 * 1024): Promise<Record<string, unknown>> {
	const contentType = getRequestHeader(event, "content-type")?.split(";", 1)[0]?.trim().toLowerCase();
	if (contentType !== "application/json") {
		throw createError({ statusCode: 415, statusMessage: "Content-Type must be application/json." });
	}
	const contentEncoding = getRequestHeader(event, "content-encoding");
	if (contentEncoding && contentEncoding.toLowerCase() !== "identity") {
		throw createError({ statusCode: 415, statusMessage: "Compressed request bodies are not supported." });
	}
	const contentLength = getRequestHeader(event, "content-length");
	if (contentLength !== undefined &&
		(!/^(0|[1-9][0-9]*)$/.test(contentLength) || Number(contentLength) > maxBytes)) {
		event.node.req.resume();
		throw createError({ statusCode: 413, statusMessage: "Request payload is too large." });
	}
	const request = event.node.req;
	const lambdaRequest = request as typeof request & { __unenv__?: unknown; body?: unknown };
	const raw = lambdaRequest.__unenv__ && (typeof lambdaRequest.body === "string" || lambdaRequest.body === null)
		? Buffer.from(lambdaRequest.body ?? "", "utf8")
		: await new Promise<Buffer>((resolve, reject) => {
			const chunks: Buffer[] = [];
			let size = 0;
			let settled = false;
			const cleanup = () => {
				request.off("data", onData);
				request.off("end", onEnd);
				request.off("error", onError);
			};
			const onData = (chunk: Buffer | string) => {
				const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				size += buffer.length;
				if (size > maxBytes) {
					settled = true;
					cleanup();
					request.resume();
					reject(createError({ statusCode: 413, statusMessage: "Request payload is too large." }));
					return;
				}
				chunks.push(buffer);
			};
			const onEnd = () => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(Buffer.concat(chunks, size));
			};
			const onError = () => {
				if (settled) return;
				settled = true;
				cleanup();
				reject(createError({ statusCode: 400, statusMessage: "Invalid JSON request body." }));
			};
			request.on("data", onData);
			request.on("end", onEnd);
			request.on("error", onError);
		});
	if (raw.length > maxBytes) {
		throw createError({ statusCode: 413, statusMessage: "Request payload is too large." });
	}
	const rawText = raw.toString("utf8");
	if (!rawText) {
		throw createError({ statusCode: 400, statusMessage: "Invalid JSON request body." });
	}
	let body: unknown;
	try {
		body = JSON.parse(rawText);
	} catch {
		throw createError({ statusCode: 400, statusMessage: "Invalid JSON request body." });
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		throw createError({ statusCode: 400, statusMessage: "Request body must be an object." });
	}
	return body as Record<string, unknown>;
}

async function authenticate(event: H3Event): Promise<ResearchPrincipal> {
	assertTransport(event);
	const url = getRequestURL(event);
	for (const key of url.searchParams.keys()) {
		if (["token", "access_token", "authorization", "api_key"].includes(key.toLowerCase())) {
			throw createError({ statusCode: 400, statusMessage: "Credentials must not be sent in the URL." });
		}
	}
	const authorization = getRequestHeader(event, "authorization");
	const pieces = authorization?.split(" ");
	const tokenParts = pieces?.[1]?.split(".");
	const tokenId = tokenParts?.[0];
	const secret = tokenParts?.[1];
	if (pieces?.length !== 2 || pieces[0] !== "Bearer" ||
		tokenParts?.length !== 2 ||
		!tokenId?.startsWith("kri_") ||
		tokenId.length !== 26 ||
		!/^[A-Za-z0-9_-]+$/.test(tokenId) ||
		secret?.length !== 43 ||
		!/^[A-Za-z0-9_-]+$/.test(secret)) {
		throw createError({ statusCode: 401, statusMessage: "Invalid research service credentials." });
	}
	const window = Math.floor(Date.now() / 60_000);
	if (window !== admissionWindow) {
		admissionWindow = window;
		admissionCount = 0;
	}
	if (admissionCount >= MAX_TOKEN_LOOKUPS_PER_MINUTE) {
		throw createError({ statusCode: 429, statusMessage: "Research integration admission limit exceeded." });
	}
	admissionCount += 1;
	const { pepper } = await config(event);
	let stored: Record<string, unknown> | undefined;
	try {
		stored = await getResearchIntegrationRecord(`token:${tokenId}`, event);
	} catch {
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
	const expectedDigest = stored && typeof stored.tokenHash === "string" ? stored.tokenHash : "";
	const actualDigest = tokenDigest(secret!, pepper);
	const expected = Buffer.from(expectedDigest, "hex");
	const actual = Buffer.from(actualDigest, "hex");
	const valid = expected.length === actual.length && timingSafeEqual(expected, actual);
	const scopes = Array.isArray(stored?.scopes) ? stored.scopes : [];
	if (!valid || stored?.recordType !== "token" || stored.revokedAt ||
		typeof stored.expiresAt !== "number" || stored.expiresAt <= Math.floor(Date.now() / 1000) ||
		!scopes.every((scope) => RESEARCH_SCOPES.includes(scope as ResearchScope))) {
		throw createError({ statusCode: 401, statusMessage: "Invalid research service credentials." });
	}
	return {
		id: tokenId!,
		scopes: scopes as ResearchScope[],
	};
}

async function applyRateLimit(principal: ResearchPrincipal, event: H3Event): Promise<void> {
	try {
		await consumeResearchRateLimit(principal.id, ["GET", "HEAD"].includes(getMethod(event)) ? "read" : "write", event);
	} catch (error) {
		if (safeStatusCode(error) === 429) throw error;
		throw createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
	}
}

function allowUnauthenticatedFailureAudit(now = Date.now()): boolean {
	const window = Math.floor(now / 60_000);
	if (window !== failureAuditWindow) {
		failureAuditWindow = window;
		failureAuditCount = 0;
	}
	if (failureAuditCount >= MAX_UNAUTHENTICATED_FAILURE_AUDITS_PER_MINUTE) return false;
	failureAuditCount += 1;
	return true;
}

function allowThrottledFailureAudit(serviceId: string, action: string, now = Date.now()): boolean {
	const window = Math.floor(now / 60_000);
	if (window !== throttledAuditWindow) {
		throttledAuditWindow = window;
		throttledAuditServicesAndActions.clear();
		throttledAuditCapacityLogged = false;
	}
	const key = `${serviceId}:${action}`;
	if (throttledAuditServicesAndActions.has(key)) return false;
	if (throttledAuditServicesAndActions.size >= MAX_TOKEN_LOOKUPS_PER_MINUTE) {
		if (!throttledAuditCapacityLogged) {
			throttledAuditCapacityLogged = true;
			console.error(JSON.stringify({
				event: "research_integration_throttled_audit_capacity_exceeded",
				serviceId,
				action,
				outcome: "failure",
				statusCode: 429,
			}));
		}
		return false;
	}
	throttledAuditServicesAndActions.add(key);
	return true;
}

export async function runResearchRequest<T>(
	event: H3Event,
	options: {
		action: string;
		scope: ResearchScope;
		target?: string | null;
	},
	operation: (principal: ResearchPrincipal, audit: (target?: string | null, statusCode?: number) => ResearchAuditEvent) => Promise<ResearchOperationResult<T>>,
): Promise<T> {
	setResponseHeader(event, "Cache-Control", "no-store");
	setResponseHeader(event, "Vary", "Authorization");
	let principal: ResearchPrincipal | undefined;
	let target = options.target ?? null;
	try {
		principal = await authenticate(event);
		await applyRateLimit(principal, event);
		if (!principal.scopes.includes(options.scope)) {
			throw createError({ statusCode: 403, statusMessage: "Research service token lacks the required scope." });
		}
		const makeAudit = (auditTarget = target, statusCode = 200) =>
			auditEvent(principal!.id, options.action, auditTarget, "success", statusCode);
		const output = await operation(principal, makeAudit);
		target = output.target ?? target;
		if (!output.auditRecorded) {
			const audit = makeAudit(target);
			if (!await recordAuditOrLog(event, audit)) {
				throw createError({ statusCode: 503, statusMessage: "Research audit storage is unavailable." });
			}
		}
		return output.result;
	} catch (error) {
		const safeClientError = error && typeof error === "object" &&
			"statusCode" in error && typeof error.statusCode === "number" &&
			error.statusCode >= 400 && error.statusCode < 500 &&
			"statusMessage" in error && typeof error.statusMessage === "string";
		const statusCode = safeClientError ? safeStatusCode(error) : 503;
		const audit = auditEvent(principal?.id ?? null, options.action, target, "failure", statusCode);
		if (!principal) {
			if (allowUnauthenticatedFailureAudit()) await recordAuditOrLog(event, audit);
		} else if (statusCode !== 429 || allowThrottledFailureAudit(principal.id, options.action)) {
			await recordAuditOrLog(event, audit);
		}
		if (safeClientError) {
			throw error;
		}
		throw createError({ statusCode: 503, statusMessage: "Research operation could not be completed." });
	}
}

export async function makeResearchToken(
	event: H3Event,
	input: { name: string; scopes: ResearchScope[]; expiresAt: number; createdBy: string },
): Promise<{ item: Record<string, unknown>; token: string; id: string }> {
	assertTransport(event);
	const { pepper } = await config(event);
	const id = `kri_${randomBytes(16).toString("base64url")}`;
	const secret = randomBytes(32).toString("base64url");
	const token = `${id}.${secret}`;
	return {
		id,
		token,
		item: {
			id: `token:${id}`,
			recordType: "token",
			name: input.name,
			tokenHash: tokenDigest(secret, pepper),
			scopes: input.scopes,
			createdAt: new Date().toISOString(),
			createdBy: input.createdBy,
			expiresAt: input.expiresAt,
		},
	};
}

export function createResearchAuditEvent(
	serviceId: string | null,
	action: string,
	target: string | null,
	outcome: "success" | "failure",
	statusCode: number,
	now = Date.now(),
): ResearchAuditEvent {
	return auditEvent(serviceId, action, target, outcome, statusCode, now);
}

export async function researchTokenPepperAvailable(event: H3Event): Promise<boolean> {
	try {
		assertTransport(event);
		await config(event);
		return true;
	} catch {
		return false;
	}
}
