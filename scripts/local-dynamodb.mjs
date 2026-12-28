import { DynamoDBClient } from "@aws-sdk/client-dynamodb";

const endpoint = process.env.NUXT_DYNAMODB_ENDPOINT || process.env.DYNAMODB_ENDPOINT;
const useLocal = process.env.NUXT_DYNAMODB_USE_LOCAL === "true" || process.env.DYNAMODB_USE_LOCAL === "true";

if (!useLocal || !endpoint) {
	throw new Error("Set NUXT_DYNAMODB_USE_LOCAL=true and a loopback NUXT_DYNAMODB_ENDPOINT.");
}
const url = new URL(endpoint);
if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
	throw new Error("Local database scripts only accept a loopback HTTP endpoint.");
}

export const churchesTable = process.env.NUXT_DYNAMODB_CHURCHES_TABLE || process.env.DYNAMODB_CHURCHES_TABLE || "churches";
export const sessionsTable = process.env.NUXT_DYNAMODB_SESSIONS_TABLE || process.env.DYNAMODB_SESSIONS_TABLE || "game-sessions";
export const challengesTable = process.env.NUXT_DYNAMODB_CHALLENGES_TABLE || process.env.DYNAMODB_CHALLENGES_TABLE || "daily-challenges";
export const researchIntegrationsTable = process.env.NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE || "research-integrations";
export const mediaCleanupsTable = process.env.NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE || "media-cleanups";
export const client = new DynamoDBClient({
	region: process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
	endpoint,
	credentials: { accessKeyId: "local", secretAccessKey: "local" },
});
