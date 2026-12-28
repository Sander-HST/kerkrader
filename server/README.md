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
| `GET /api/admin/churches` | Lists/searches/filters/paginates churches for an authorized admin. |
| `POST /api/admin/churches` | Creates a server-ID draft church after input validation. |
| `GET /api/admin/churches/:id` | Reads a protected admin church projection. |
| `PUT /api/admin/churches/:id` | Validates and conditionally updates a catalog record. |
| `PATCH /api/admin/churches/:id` | Archives a church without deleting it. |
| `POST /api/admin/churches/:id/photos` | Streams one bounded image, validates/re-encodes it, then stores WebP original and thumbnail. |
| `PUT /api/admin/churches/:id/photos` | Updates photo ordering and primary selection. |
| `DELETE /api/admin/churches/:id/photos/:photoId` | Removes photo metadata without deleting the S3 objects. |
| `/api/admin/challenges/*` | Protected calendar, draft, preview, validation, publication, and generation operations. |
| `GET /api/admin/dashboard` | Returns protected catalog and schedule aggregates. |

The API-backed provider uses an HttpOnly session cookie; unrevealed answers remain server-side.

Admin handlers must use `requireAdmin(event)` from `utils/admin-auth.ts`. It checks the encrypted admin cookie and the live email allowlist on each request and rejects cross-origin mutations. Admin sessions use the separate `kerkrader_admin` cookie and never reuse the game session or persist OIDC tokens. See [Development](../docs/DEVELOPMENT.md) for the OIDC dependency choice, environment variables, Google Cloud setup, and production forwarding requirements.

## Data access

[`repositories/churches.ts`](repositories/churches.ts) provides church lookup and active-catalog retrieval. [`repositories/game-sessions.ts`](repositories/game-sessions.ts) persists sessions using conditional writes. Both tables use an `id` key. [`utils/dynamodb.ts`](utils/dynamodb.ts) creates the shared AWS SDK clients and selects a local endpoint and local credentials when configured for DynamoDB Local.

The database endpoint, region, local-mode flag, and table name come from Nuxt runtime configuration. See [Architecture](../docs/ARCHITECTURE.md) for the variables and production boundary.

Church records store media as relative `media/churches/{opaque-uuid}/original.webp` and `thumbnail.webp` object keys, not absolute image URLs. `repositories/churches.ts` stores server-only management fields under `management`; admin handlers expose them only after `requireAdmin(event)`. The public game uses explicit prompt/reveal projections. Game sessions store a gameplay-only church snapshot to preserve active rounds across catalog edits and archival, without copying admin photo metadata.

`utils/church-photo-processing.ts` restricts uploads to bounded JPEG/PNG/WebP input, verifies decoded format and dimensions with Sharp, re-encodes WebP original/thumbnail buffers, and strips image metadata before storage. `utils/church-media-storage.ts` shares an AWS SDK S3 client at module scope. Local mode uses the MinIO endpoint and development-only credentials; production must use the Lambda IAM role. The API accepts no object keys from clients and does not store raw uploads. Failed writes and conditional catalog commits trigger best-effort deletion of only the newly generated objects; photo removal keeps object bytes so active snapshots remain valid.

The production Lambda role currently has no S3 permissions. The infrastructure owner must add only `s3:PutObject` and `s3:DeleteObject` for `media/churches/*` in the private media bucket, and forward `X-CSRF-Token` and `X-Photo-Metadata` through the uncached CloudFront `/api/*` behavior. `Content-Type`, cookies, query strings, and `Origin` are already forwarded. The upload is same-origin, so no MinIO/S3 browser CORS is required. Do not log request bodies, the photo metadata header, credentials, or object keys.

The protected admin challenge workflow stores versioned date-keyed drafts and immutable published snapshots in the configured `daily-challenges` table. Public gameplay resolves the current Amsterdam date from the published snapshot and keeps answers server-side; a missing publication is generated and atomically frozen before play, preserving any manual draft. Church usage counts and latest dates are based on published schedules, not player activity. Production table provisioning and scoped Lambda permissions remain infrastructure-owner work; see [Architecture](../docs/ARCHITECTURE.md).

For local database setup and tests, see [Development](../docs/DEVELOPMENT.md). See the [root README](../README.md) for the project overview and [backend agent guidance](AGENTS.md) for implementation conventions.
