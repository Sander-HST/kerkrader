import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { DeleteTableCommand, ResourceNotFoundException } from "@aws-sdk/client-dynamodb";
import { client } from "./local-dynamodb.mjs";

const suffix = randomUUID();
const tables = [`e2e-churches-${suffix}`, `e2e-sessions-${suffix}`, `e2e-challenges-${suffix}`];
const env = {
	...process.env,
	NUXT_DYNAMODB_CHURCHES_TABLE: tables[0],
	NUXT_DYNAMODB_SESSIONS_TABLE: tables[1],
	NUXT_DYNAMODB_CHALLENGES_TABLE: tables[2],
	NUXT_PUBLIC_DEV_GAME_RESET_ENABLED: "true",
};

function run(...args) {
	execFileSync(process.execPath, args, { env, stdio: "inherit" });
}

let failure;
try {
	run(resolve("scripts", "init-dynamodb.mjs"));
	run(resolve("scripts", "seed-dynamodb.mjs"));
	run(resolve("node_modules", "@playwright", "test", "cli.js"), "test");
	run(resolve("node_modules", "@playwright", "test", "cli.js"), "test", "--config=playwright.cartography.config.mjs");
} catch (error) {
	failure = error;
}
try {
	for (const tableName of tables) {
		try {
			await client.send(new DeleteTableCommand({ TableName: tableName }));
		} catch (error) {
			if (!(error instanceof ResourceNotFoundException)) {
				console.error(`Could not remove temporary end-to-end table "${tableName}".`, error);
				failure ??= error;
			}
		}
	}
} finally {
	client.destroy();
}
if (failure) throw failure;
