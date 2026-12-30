import { setResponseHeader, setResponseStatus } from "h3";
import { createResearchTokenRecord, writeResearchAudit } from "../../../../../repositories/research-integrations";
import { requireAdmin } from "../../../../../utils/admin-auth";
import {
	createResearchAuditEvent,
	makeResearchToken,
	readBoundedJsonBody,
	researchTokenPepperAvailable,
	RESEARCH_SCOPES,
} from "../../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	setResponseHeader(event, "Cache-Control", "no-store");
	const admin = await requireAdmin(event);
	if (!await researchTokenPepperAvailable(event)) {
		throw createError({ statusCode: 503, statusMessage: "Research token issuance is not configured." });
	}
	const body = await readBoundedJsonBody(event, 4 * 1024);
	if (Object.keys(body).some((key) => !["name", "scopes", "expiresInDays"].includes(key))) {
		throw createError({ statusCode: 400, statusMessage: "Unexpected token fields." });
	}
	if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 80 ||
		!Array.isArray(body.scopes) || body.scopes.length < 1 || body.scopes.length > RESEARCH_SCOPES.length ||
		!body.scopes.every((scope) => typeof scope === "string" && RESEARCH_SCOPES.includes(scope as typeof RESEARCH_SCOPES[number])) ||
		new Set(body.scopes).size !== body.scopes.length ||
		!Number.isInteger(body.expiresInDays) || Number(body.expiresInDays) < 1 || Number(body.expiresInDays) > 90) {
		throw createError({ statusCode: 400, statusMessage: "Invalid token name, scopes, or expiry." });
	}
	const now = Math.floor(Date.now() / 1000);
	const token = await makeResearchToken(event, {
		name: body.name.trim(),
		scopes: body.scopes as typeof RESEARCH_SCOPES[number][],
		expiresAt: now + Number(body.expiresInDays) * 24 * 60 * 60,
		createdBy: admin.identity.sub,
	});
	const audit = createResearchAuditEvent(`admin:${admin.identity.sub}`, "issue-research-token", token.id, "success", 201);
	try {
		await createResearchTokenRecord(token.item, audit, event);
	} catch {
		const failure = createResearchAuditEvent(`admin:${admin.identity.sub}`, "issue-research-token", token.id, "failure", 503);
		try {
			await writeResearchAudit(failure, event);
		} catch {
			console.error(JSON.stringify({ event: "research_integration_audit_write_failed", action: "issue-research-token", outcome: "failure", statusCode: 503 }));
		}
		throw createError({ statusCode: 503, statusMessage: "Research token could not be issued." });
	}
	setResponseStatus(event, 201);
	return {
		id: token.id,
		token: token.token,
		name: body.name.trim(),
		scopes: body.scopes,
		expiresAt: new Date(token.item.expiresAt as number * 1000).toISOString(),
		notice: "Save this token now. It cannot be retrieved again.",
	};
});
