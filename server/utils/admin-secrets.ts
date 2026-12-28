import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { createError } from "h3";

export interface AdminSecrets {
	appSecret: string;
	adminEmails: string;
	oauth: { google: { clientId: string; clientSecret: string } };
}

const CACHE_MS = 5 * 60 * 1000;

function unavailable() {
	return createError({ statusCode: 503, statusMessage: "Admin authentication is unavailable." });
}

function parseSecret(secret: string | undefined): AdminSecrets {
	if (!secret) throw unavailable();
	const value: unknown = JSON.parse(secret);
	if (!value || typeof value !== "object" || Array.isArray(value)) throw unavailable();
	const fields = value as Record<string, unknown>;
	if (
		typeof fields.NUXT_APP_SECRET !== "string" ||
		fields.NUXT_APP_SECRET.length < 32 ||
		typeof fields.NUXT_OAUTH_GOOGLE_CLIENT_ID !== "string" ||
		!fields.NUXT_OAUTH_GOOGLE_CLIENT_ID.trim() ||
		typeof fields.NUXT_OAUTH_GOOGLE_CLIENT_SECRET !== "string" ||
		!fields.NUXT_OAUTH_GOOGLE_CLIENT_SECRET.trim() ||
		typeof fields.NUXT_ADMIN_EMAILS !== "string"
	) throw unavailable();
	return {
		appSecret: fields.NUXT_APP_SECRET,
		adminEmails: fields.NUXT_ADMIN_EMAILS,
		oauth: { google: {
			clientId: fields.NUXT_OAUTH_GOOGLE_CLIENT_ID,
			clientSecret: fields.NUXT_OAUTH_GOOGLE_CLIENT_SECRET,
		} },
	};
}

export function createAdminSecretsLoader(
	fetchSecret: (id: string) => Promise<string | undefined>,
	now: () => number = () => Date.now(),
) {
	let cache: { id: string; value: AdminSecrets; expiresAt: number } | undefined;
	let pending: { id: string; promise: Promise<AdminSecrets> } | undefined;
	let generation = 0;
	return async (id: string): Promise<AdminSecrets> => {
		if (!id.trim()) throw unavailable();
		if (cache?.id === id && now() < cache.expiresAt) return cache.value;
		if (pending?.id === id) return pending.promise;
		const current = ++generation;
		const promise = (async () => {
			try {
				const value = parseSecret(await fetchSecret(id));
				if (generation === current) cache = { id, value, expiresAt: now() + CACHE_MS };
				return value;
			} catch {
				if (generation === current) cache = undefined;
				throw unavailable();
			}
		})();
		pending = { id, promise };
		try {
			return await promise;
		} finally {
			if (pending?.promise === promise) pending = undefined;
		}
	};
}

let client: SecretsManagerClient | undefined;
export const loadAdminSecrets = createAdminSecretsLoader(async (id) => {
	client ??= new SecretsManagerClient({
		region: process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
	});
	const result = await client.send(new GetSecretValueCommand({ SecretId: id }));
	return result.SecretString;
});
