# Server and data access

This directory contains Nitro API handlers and the DynamoDB access layer. It is backend groundwork for the game, not yet a complete server-authoritative gameplay implementation.

## API routes

| Route | Current behavior |
| --- | --- |
| `GET /api/health` | Returns a basic application health response. |
| `GET /api/health/database` | Checks whether the configured DynamoDB table can be described; returns an error if it is unavailable. |
| `GET /api/daily` | Returns the current UTC date, not a daily challenge. |
| `POST /api/guess` | Placeholder handler; does not validate or score a game guess. |

The playable frontend currently uses the mock provider instead of these gameplay endpoints.

## Data access

[`repositories/churches.ts`](repositories/churches.ts) provides basic church lookup and save operations using a table keyed by `id`. [`utils/dynamodb.ts`](utils/dynamodb.ts) creates the shared AWS SDK clients and selects a local endpoint and local credentials when configured for DynamoDB Local.

The database endpoint, region, local-mode flag, and table name come from Nuxt runtime configuration. See [Architecture](../docs/ARCHITECTURE.md) for the variables and production boundary.

Church records store media as relative `media/churches/{opaque-id}/original.webp` and `thumbnail.webp` object keys, not absolute image URLs. The current backend has no S3 operation or S3 SDK client; the browser resolves image keys through the public media base URL. Do not add S3 endpoint or credential configuration or Lambda permissions until a real server-side media operation is introduced.

## Next boundary

A production backend still needs request validation, challenge and session handling, and server-authoritative scoring. It must not expose unrevealed answers or trust client-supplied scores or game state.

For local database setup and tests, see [Development](../docs/DEVELOPMENT.md). See the [root README](../README.md) for the project overview and [backend agent guidance](AGENTS.md) for implementation conventions.
