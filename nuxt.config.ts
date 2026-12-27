// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
	modules: [
		"@nuxt/a11y",
		"@nuxt/eslint",
		"@nuxt/image",
		"@nuxt/ui",
		"@nuxtjs/leaflet",
	],
	compatibilityDate: "2025-07-15",
	devtools: { enabled: true },
	css: ["~/assets/styles/main.css", "~/assets/styles/main.scss"],
	runtimeConfig: {
		appSecret: process.env.NUXT_APP_SECRET || "",
		appURL:
			process.env.NUXT_APP_URL ||
			(process.env.NODE_ENV === "production"
				? "https://kerkrader.nl"
				: "http://localhost:3000"),
		adminEmails: process.env.NUXT_ADMIN_EMAILS || "",
		oauth: {
			google: {
				clientId: process.env.NUXT_OAUTH_GOOGLE_CLIENT_ID || "",
				clientSecret: process.env.NUXT_OAUTH_GOOGLE_CLIENT_SECRET || "",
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
		mediaBucket: process.env.NUXT_MEDIA_BUCKET || "",
		public: {
			mediaBaseUrl: process.env.NUXT_PUBLIC_MEDIA_BASE_URL || "/",
			devGameResetEnabled: process.env.NUXT_PUBLIC_DEV_GAME_RESET_ENABLED === "true",
		},
	},
	nitro: {
		preset: process.env.NITRO_PRESET,
		output: {
			dir: process.env.NITRO_OUTPUT_DIR || ".output",
		},
		prerender: {
			routes: ["/", "/raad", "/resultaat", "/admin", "/admin/inloggen"],
		},
	},
});
