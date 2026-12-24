# Frontend and gameplay guidance

Follow the root [AGENTS.md](../AGENTS.md), [Product](../docs/PRODUCT.md), and [Architecture](../docs/ARCHITECTURE.md).

- Keep Nuxt pages focused on route composition and player flow; put reusable UI in `components/`, shared state/provider interaction in `composables/`, and game-domain types/helpers/provider logic in `game/`.
- Use Vue `<script setup lang="ts">`, explicit component props/events, existing Nuxt conventions, and types from `game/models.ts`. Keep gameplay transitions behind `GameProvider`; do not duplicate rules in components.
- Current styling combines Tailwind utility classes, Nuxt UI dependencies, and custom SCSS in `assets/styles/` with shared tokens. Extend existing tokens and styles instead of adding a competing design system.
- Keep visible player copy in Dutch. Preserve clear labels, focus/keyboard operation, status announcements, and responsive desktop/mobile layouts. Map interaction must retain a non-map coordinate-entry alternative.
- Keep map and browser-only libraries inside client-safe boundaries such as `<ClientOnly>`. Avoid touching browser globals during SSR or prerender; test changes against the configured prerendered routes.
- Treat the current mock provider as demo-only: do not expose its full answer dataset as a model for a production API. Use only prompt-safe data before reveal and do not compute trusted scores in the UI.
- Do not make a map provider change without matching attribution and a terms review.
