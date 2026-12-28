import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "./tests/e2e",
	testMatch: "game-map-custom.spec.mjs",
	timeout: 120_000,
	expect: { timeout: 15_000 },
	workers: 1,
	reporter: "list",
	use: {
		baseURL: "http://127.0.0.1:4180",
		headless: true,
		actionTimeout: 15_000,
		navigationTimeout: 30_000,
		trace: "retain-on-failure",
	},
	webServer: {
		command: "npm run dev -- --host 127.0.0.1 --port 4180",
		url: "http://127.0.0.1:4180/api/daily",
		timeout: 120_000,
		reuseExistingServer: false,
		env: {
			NUXT_PUBLIC_GAME_MAP_MODE: "custom",
			NUXT_PUBLIC_CARTOGRAPHY_ARCHIVE_URL: "http://127.0.0.1:8088/netherlands.pmtiles",
			NUXT_PUBLIC_CARTOGRAPHY_MANIFEST_URL: "",
			NUXT_PUBLIC_CARTOGRAPHY_GLYPHS_URL: "",
		},
	},
});
