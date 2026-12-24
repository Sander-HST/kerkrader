# ADR-001: Nuxt and Nitro

- **Status:** Accepted

## Context

The repository is a Nuxt 4/Vue 3 application. `nuxt.config.ts` configures Nitro and server routes, and `package.json` provides application and deployment build scripts.

## Decision

Use Nuxt and Nitro as the full-stack application framework, with TypeScript for frontend, server, and game contracts.

## Alternatives considered

- Separate frontend and API frameworks. No such split is configured in this repository.

## Consequences

- One project can build the UI and server routes; app and server types can be coordinated.
- Frontend and server boundaries still need to protect server-only data; shared code must not leak answers to the browser.
