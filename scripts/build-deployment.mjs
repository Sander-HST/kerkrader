import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build as buildWithEsbuild } from "esbuild";

const target = process.argv[2];
const targets = {
	lambda: {
		command: "build",
		preset: "aws-lambda",
		outputDir: ".output/lambda",
	},
	static: {
		command: "generate",
		preset: "static",
		outputDir: ".output/static",
	},
};
const build = targets[target];

if (!build) {
	throw new Error(`Unknown deployment build target: ${target || "(missing)"}`);
}

const nuxtCli = fileURLToPath(
	new URL("../node_modules/nuxt/bin/nuxt.mjs", import.meta.url),
);
const result = spawnSync(process.execPath, [nuxtCli, build.command], {
	stdio: "inherit",
	env: {
		...process.env,
		// Never bake local database or development controls into deployment builds.
		NUXT_DYNAMODB_ENDPOINT: "",
		DYNAMODB_ENDPOINT: "",
		NUXT_DYNAMODB_USE_LOCAL: "false",
		DYNAMODB_USE_LOCAL: "false",
		NUXT_PUBLIC_MEDIA_BASE_URL: "/",
		NUXT_PUBLIC_DEV_GAME_RESET_ENABLED: "false",
		NITRO_OUTPUT_DIR: build.outputDir,
		NITRO_PRESET: build.preset,
	},
});

if (result.error) {
	throw result.error;
}

if (result.status !== 0) {
	process.exitCode = result.status ?? 1;
} else if (target === "lambda") {
	await buildWithEsbuild({
		entryPoints: ["server/workers/media-cleanup.ts"],
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		outfile: ".output/lambda/media-cleanup.mjs",
	});
}
