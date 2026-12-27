# Server and data access

This directory contains Nitro gameplay handlers and the DynamoDB access layer.

## API routes

| Route | Current behavior |
| --- | --- |
| `GET /api/health` | Returns a basic application health response. |
| `GET /api/health/database` | Checks whether the configured DynamoDB table can be described; returns an error if it is unavailable. |
| `GET /api/daily` | Returns Amsterdam-day challenge metadata and safe prompts. |
| `POST /api/game/start` | Starts or resumes an anonymous session. |
| `GET /api/game` | Restores the current safe session and prompt. |
| `POST /api/game/guess` | Validates and scores a guess, revealing that round. |
| `POST /api/game/next` | Advances a revealed round or completes the game. |
| `GET /api/game/result` | Returns the completed result. |
| `GET /api/auth/google` | Starts Google OIDC sign-in with state, nonce, and PKCE S256. |
| `GET /api/auth/callback` | Validates the OIDC response and establishes an allowlisted admin session. |
| `POST /api/auth/logout` | Clears the admin session after same-origin and CSRF validation. |
| `GET /api/admin/session` | Returns the current authorized admin identity and CSRF token. |

The API-backed provider uses an HttpOnly session cookie; unrevealed answers remain server-side.

Admin handlers must use `requireAdmin(event)` from `utils/admin-auth.ts`. It checks the encrypted admin cookie and the live email allowlist on each request and rejects cross-origin mutations. Admin sessions use the separate `kerkrader_admin` cookie and never reuse the game session or persist OIDC tokens. See [Development](../docs/DEVELOPMENT.md) for the OIDC dependency choice, environment variables, Google Cloud setup, and production forwarding requirements.

## Data access

[`repositories/churches.ts`](repositories/churches.ts) provides church lookup and active-catalog retrieval. [`repositories/game-sessions.ts`](repositories/game-sessions.ts) persists sessions using conditional writes. Both tables use an `id` key. [`utils/dynamodb.ts`](utils/dynamodb.ts) creates the shared AWS SDK clients and selects a local endpoint and local credentials when configured for DynamoDB Local.

The database endpoint, region, local-mode flag, and table name come from Nuxt runtime configuration. See [Architecture](../docs/ARCHITECTURE.md) for the variables and production boundary.

Church records store media as relative `media/churches/{opaque-id}/original.webp` and `thumbnail.webp` object keys, not absolute image URLs. The current backend has no S3 operation or S3 SDK client; the browser resolves image keys through the public media base URL. Do not add S3 endpoint or credential configuration or Lambda permissions until a real server-side media operation is introduced.

## Next boundary

Production still needs a sessions table, TTL configuration, and Lambda permissions in Terraform. Do not expose unrevealed answers or trust client-supplied scores or game state.

For local database setup and tests, see [Development](../docs/DEVELOPMENT.md). See the [root README](../README.md) for the project overview and [backend agent guidance](AGENTS.md) for implementation conventions.
