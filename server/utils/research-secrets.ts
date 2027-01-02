import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { createError } from "h3";

const CACHE_MS = 5 * 60 * 1000;

function unavailable() {
	return createError({ statusCode: 503, statusMessage: "Research integration is unavailable." });
}

export function createResearchPepperLoader(
	fetchSecret: (id: string) => Promise<string | undefined>,
	now: () => number = () => Date.now(),
) {
	let cache: { id: string; value: string; expiresAt: number } | undefined;
	let pending: { id: string; promise: Promise<string> } | undefined;
	let generation = 0;
	return async (id: string): Promise<string> => {
		if (!id.trim()) throw unavailable();
		if (cache?.id === id && now() < cache.expiresAt) return cache.value;
		if (pending?.id === id) return pending.promise;
		const current = ++generation;
		const promise = (async () => {
			try {
				const raw = await fetchSecret(id);
				const parsed: unknown = JSON.parse(raw ?? "");
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw unavailable();
				const value = (parsed as Record<string, unknown>).NUXT_RESEARCH_TOKEN_PEPPER;
				if (typeof value !== "string" || value.replace(/\s/g, "").length < 32) throw unavailable();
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
export const loadResearchPepper = createResearchPepperLoader(async (id) => {
	client ??= new SecretsManagerClient({
		region: process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
	});
	const result = await client.send(new GetSecretValueCommand({ SecretId: id }));
	return result.SecretString;
});
