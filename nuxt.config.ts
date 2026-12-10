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
});
