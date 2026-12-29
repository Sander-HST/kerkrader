// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
	modules: [
		"@nuxt/a11y",
		"@nuxt/eslint",
		"@nuxt/image",
		"@nuxt/ui",
		"@nuxtjs/leaflet",
	],
	ui: { fonts: false },
	compatibilityDate: "2025-07-15",
	devtools: { enabled: true },
	css: ["~/assets/styles/main.css", "~/assets/styles/main.scss"],
	vite: {
		optimizeDeps: { exclude: ["maplibre-gl"] },
	},
	hooks: {
		"pages:extend"(pages) {
			if (process.env.NODE_ENV !== "development") {
				const index = pages.findIndex((page) => page.file?.endsWith("/dev/cartography.vue"));
				if (index !== -1) pages.splice(index, 1);
			}
		},
	},
	runtimeConfig: {
		appSecret: "",
		appURL: "",
		adminEmails: "",
		oauth: {
			google: {
				clientId: "",
				clientSecret: "",
			},
		},
		awsRegion:
			process.env.NUXT_AWS_REGION || process.env.AWS_REGION || "eu-west-1",
		dynamodbEndpoint:
			process.env.NUXT_DYNAMODB_ENDPOINT ||
			process.env.DYNAMODB_ENDPOINT ||
			"",
		dynamodbUseLocal:
			process.env.NUXT_DYNAMODB_USE_LOCAL === "true" ||
			process.env.DYNAMODB_USE_LOCAL === "true",
		dynamodbChurchesTable:
			process.env.NUXT_DYNAMODB_CHURCHES_TABLE ||
			process.env.DYNAMODB_CHURCHES_TABLE ||
			"churches",
		dynamodbSessionsTable:
			process.env.NUXT_DYNAMODB_SESSIONS_TABLE ||
			process.env.DYNAMODB_SESSIONS_TABLE ||
			"game-sessions",
		dynamodbChallengesTable:
			process.env.NUXT_DYNAMODB_CHALLENGES_TABLE ||
			process.env.DYNAMODB_CHALLENGES_TABLE ||
			"daily-challenges",
		dynamodbResearchIntegrationsTable:
			process.env.NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE ||
			"research-integrations",
		dynamodbMediaCleanupsTable:
			process.env.NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE ||
			"media-cleanups",
		researchTokenPepper: "",
		mediaBucket: process.env.NUXT_MEDIA_BUCKET || "",
		mediaEndpoint: process.env.NUXT_MEDIA_ENDPOINT || "",
		mediaUseLocal: process.env.NUXT_MEDIA_USE_LOCAL === "true",
		mediaAccessKey: process.env.NUXT_MEDIA_ACCESS_KEY || process.env.MINIO_ROOT_USER || "",
		mediaSecretKey: process.env.NUXT_MEDIA_SECRET_KEY || process.env.MINIO_ROOT_PASSWORD || "",
		public: {
			mediaBaseUrl: process.env.NUXT_PUBLIC_MEDIA_BASE_URL || "/",
			devGameResetEnabled: process.env.NUXT_PUBLIC_DEV_GAME_RESET_ENABLED === "true",
			cartographyArchiveUrl: process.env.NUXT_PUBLIC_CARTOGRAPHY_ARCHIVE_URL || "",
			cartographyManifestUrl: process.env.NUXT_PUBLIC_CARTOGRAPHY_MANIFEST_URL || "",
			cartographyGlyphsUrl: process.env.NUXT_PUBLIC_CARTOGRAPHY_GLYPHS_URL || "",
		},
	},
	nitro: {
		preset: process.env.NITRO_PRESET,
		output: {
			dir: process.env.NITRO_OUTPUT_DIR || ".output",
		},
		prerender: {
			ignore: ["/api/"],
			routes: ["/", "/raad", "/resultaat", "/admin", "/admin/inloggen", "/admin/uitdagingen", "/admin/kerken", "/admin/kerken/nieuw", "/admin/integraties"],
		},
	},
});
