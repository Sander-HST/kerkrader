import { getRouterParam, setResponseHeader } from "h3";
import {
	revokeResearchTokenRecord,
	writeResearchAudit,
} from "../../../../../repositories/research-integrations";
import { requireAdmin } from "../../../../../utils/admin-auth";
import { createResearchAuditEvent } from "../../../../../utils/research-integration";

export default defineEventHandler(async (event) => {
	setResponseHeader(event, "Cache-Control", "no-store");
	const admin = await requireAdmin(event);
	const id = getRouterParam(event, "id") ?? "";
	if (!/^kri_[A-Za-z0-9_-]{22}$/.test(id)) {
		throw createError({ statusCode: 400, statusMessage: "Invalid research token ID." });
	}
	const now = new Date().toISOString();
	const audit = createResearchAuditEvent(`admin:${admin.identity.sub}`, "revoke-research-token", id, "success", 200);
	try {
		await revokeResearchTokenRecord(`token:${id}`, audit, event, now);
	} catch (error) {
		if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) {
			const failure = createResearchAuditEvent(`admin:${admin.identity.sub}`, "revoke-research-token", id, "failure", 404);
			try {
				await writeResearchAudit(failure, event);
			} catch {
				console.error(JSON.stringify({ event: "research_integration_audit_write_failed", action: "revoke-research-token", outcome: "failure", statusCode: 404 }));
			}
			throw error;
		}
		const failure = createResearchAuditEvent(`admin:${admin.identity.sub}`, "revoke-research-token", id, "failure", 503);
		try {
			await writeResearchAudit(failure, event);
		} catch {
			console.error(JSON.stringify({ event: "research_integration_audit_write_failed", action: "revoke-research-token", outcome: "failure", statusCode: 503 }));
		}
		throw createError({ statusCode: 503, statusMessage: "Research token could not be revoked." });
	}
	return { id, revokedAt: now };
});
