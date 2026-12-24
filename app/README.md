# Frontend and game

This directory contains the Nuxt/Vue interface and the current browser-side game implementation. Players move from the landing page through five church-location guesses to a results screen.

## Where to look

| Path | Responsibility |
| --- | --- |
| [pages/index.vue](pages/index.vue) | Landing page and entry point |
| [pages/raad.vue](pages/raad.vue) | Clue, map, guess, and reveal flow |
| [pages/resultaat.vue](pages/resultaat.vue) | Final score, round results, countdown, and sharing |
| [components/](components/) | Church image, progress, and interactive map UI |
| [composables/useDailyGame.ts](composables/useDailyGame.ts) | Connects the UI to the provider and manages local session state |
| [game/](game/) | Game types, mock provider, date, session, and scoring helpers |
| [assets/styles/](assets/styles/) | Tailwind entry point, SCSS styles, and design tokens |

## How a game works

The typed [`GameProvider`](game/models.ts) exposes challenge, session, guess, reveal, and result operations. [`useDailyGame`](composables/useDailyGame.ts) consumes that contract; its default implementation is [`mockGameProvider`](game/mockProvider.ts). Provider operations can return values or promises, leaving room for a future server-backed provider.

The mock rotates five church records by date and stores progress, including a draft marker, in LocalStorage for the current Amsterdam calendar day. [`geometry.ts`](game/geometry.ts) calculates Haversine distance and a provisional score of up to 1,000 points per round.

The map uses Leaflet inside `<ClientOnly>` for Nuxt compatibility. Esri World Imagery is the default tile source; the tile URL and attribution can be configured at build time as described in [Development](../docs/DEVELOPMENT.md).

## Current limitations

The mock sends church answers and scoring logic to the browser. It is not suitable for authoritative production gameplay. All church images are schematic placeholders, and the small dataset repeats. Provider terms, photo licensing, and historical copy need review before release.

See the [root README](../README.md) to start the app, [Product](../docs/PRODUCT.md) for the experience, and [frontend agent guidance](AGENTS.md) for implementation conventions.
