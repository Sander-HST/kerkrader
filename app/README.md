# Frontend and game

This directory contains the Nuxt/Vue interface and API-backed game provider. Players move from the landing page through five church-location guesses to a results screen.

## Where to look

| Path | Responsibility |
| --- | --- |
| [pages/index.vue](pages/index.vue) | Landing page and entry point |
| [pages/raad.vue](pages/raad.vue) | Clue, map, guess, and reveal flow |
| [pages/resultaat.vue](pages/resultaat.vue) | Final score, round results, countdown, and sharing |
| [components/](components/) | Church image, progress, and interactive map UI |
| [composables/useDailyGame.ts](composables/useDailyGame.ts) | Connects the UI to the provider and manages draft markers |
| [game/](game/) | Game types, API provider, and shared date and geometry helpers |
| [assets/styles/](assets/styles/) | Tailwind entry point, SCSS styles, and design tokens |

## How a game works

The typed [`GameProvider`](game/models.ts) exposes challenge, session, guess, reveal, and result operations. [`useDailyGame`](composables/useDailyGame.ts) consumes its default [`apiGameProvider`](game/apiProvider.ts), which calls Nitro.

The server uses the published five-round snapshot for the Amsterdam date, generating and freezing one if missing, persists authoritative progress, and calculates distance and score. Only an unsubmitted marker is stored in LocalStorage.

The game map uses a lazily loaded MapLibre/PMTiles renderer inside `<ClientOnly>`. Local development uses the range-enabled archive URL in `.env.example`; production reads the active map manifest. The admin church editor retains its separate Leaflet location picker.

## Current limitations

The five local seed images are schematic placeholders, and the small dataset repeats. Provider terms, photo licensing, and historical copy need review before release. Production provisioning and deployment remain unverified. Dynamic admin church URLs need a verified static routing fallback; see [Development](../docs/DEVELOPMENT.md).

See the [root README](../README.md) to start the app, [Product](../docs/PRODUCT.md) for the experience, and [frontend agent guidance](AGENTS.md) for implementation conventions.
