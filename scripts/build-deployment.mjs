import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
		NITRO_OUTPUT_DIR: build.outputDir,
		NITRO_PRESET: build.preset,
	},
});

if (result.error) {
	throw result.error;
}

if (result.status !== 0) {
	process.exitCode = result.status ?? 1;
}
