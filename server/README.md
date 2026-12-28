# Server and data access

This directory contains Nitro gameplay handlers and the DynamoDB access layer.

## API routes

| Route | Current behavior |
| --- | --- |
| `GET /api/health` | Returns a basic application health response. |
| `GET /api/health/database` | Checks that the configured churches and challenges tables can be described and are active; returns 503 otherwise. |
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
| `PATCH /api/admin/churches/:id/photos/:photoId/review` | Approves or rejects an imported photo on a draft church. |
| `PUT /api/admin/churches/:id/photos` | Updates photo ordering and primary selection. |
| `DELETE /api/admin/churches/:id/photos/:photoId` | Removes photo metadata without deleting the S3 objects. |
| `/api/admin/challenges/*` | Protected calendar, draft, preview, validation, publication, and generation operations. |
| `GET /api/admin/dashboard` | Returns protected catalog and schedule aggregates. |
| `POST /api/integrations/research/churches/:id/photos` | Imports a Commons photo into a draft using the dedicated `media:import` scope. |

The API-backed provider uses an HttpOnly session cookie; unrevealed answers remain server-side.

Admin handlers must use `requireAdmin(event)` from `utils/admin-auth.ts`. It checks the encrypted admin cookie and the configured email allowlist on each request and rejects cross-origin mutations. Admin sessions use the separate `kerkrader_admin` cookie and never reuse the game session or persist OIDC tokens. See [Development](../docs/DEVELOPMENT.md) for the OIDC dependency choice, environment variables, Google Cloud setup, and production forwarding requirements.

When `NUXT_ADMIN_SECRET_ID` is set, admin and sign-in requests load the configured Secrets Manager `SecretString` JSON with `NUXT_APP_SECRET`, `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`, and `NUXT_ADMIN_EMAILS`. `NUXT_APP_URL` remains a separate environment setting. Values are cached for at most five minutes; failed refreshes fail closed, and rotating the session secret invalidates existing admin sessions. Without a secret ID, local environment configuration remains supported.

## Data access

[`repositories/churches.ts`](repositories/churches.ts) provides church lookup and active-catalog retrieval. [`repositories/game-sessions.ts`](repositories/game-sessions.ts) persists sessions using conditional writes. Both tables use an `id` key. [`utils/dynamodb.ts`](utils/dynamodb.ts) creates the shared AWS SDK clients and selects a local endpoint and local credentials when configured for DynamoDB Local.

The database endpoint, region, local-mode flag, and table name come from Nuxt runtime configuration. See [Architecture](../docs/ARCHITECTURE.md) for the variables and production boundary.

Church records store media as relative `media/churches/{opaque-uuid}/original.webp` and `thumbnail.webp` object keys, not absolute image URLs. `repositories/churches.ts` stores server-only management fields under `management`; admin handlers expose them only after `requireAdmin(event)`. The public game uses explicit prompt/reveal projections. Game sessions store a gameplay-only church snapshot to preserve active rounds across catalog edits and archival, without copying admin photo metadata.

`utils/church-photo-processing.ts` restricts uploads to bounded JPEG/PNG/WebP input, verifies decoded format and dimensions with Sharp, re-encodes WebP original/thumbnail buffers, and strips image metadata before storage. `utils/church-media-storage.ts` shares an AWS SDK S3 client at module scope. Local mode uses the MinIO endpoint and development-only credentials; production must use the Lambda IAM role. The API accepts no object keys from clients and does not store raw uploads. Manual uploads retain their existing compensating cleanup behavior.

The supported Nitro plugin `server/plugins/aws-lambda-binary.ts` restores API Gateway v2 base64 bodies to exact `Buffer` data before Nitro's local Lambda call. The photo handler reads that raw body with H3 and still enforces the 3 MiB limit.

Terraform configures the Lambda role for `s3:PutObject` and `s3:DeleteObject` on `media/churches/*` in the private media bucket. Deployment must forward `X-CSRF-Token` and `X-Photo-Metadata` through the uncached CloudFront `/api/*` behavior, along with `Content-Type`, cookies, query strings, and `Origin`. The upload is same-origin, so no MinIO/S3 browser CORS is required. Do not log request bodies, the photo metadata header, credentials, or object keys.

Remote research imports accept only HTTPS Wikimedia Commons file and image URLs. DNS is resolved to and pinned to vetted public IPv4 addresses for each request; redirects, credentials, non-identity encodings, oversized responses, unsupported image formats and unverified or unsupported licenses are rejected. The Commons API must confirm the image URL, source page, author, and CC BY 4.0, CC BY-SA 4.0, or CC0 1.0 terms. The server downloads no more than 3 MiB and processes the bytes through the same Sharp and S3 media pipeline. Imported photos remain pending human review; the admin photo editor exposes source/license links and approval/rejection actions, and a pending/rejected primary photo cannot be published.

Before creating S3 objects, an import writes an unexpired cleanup record to the dedicated `media-cleanups` DynamoDB table. The church photo append, import idempotency response, audit event, and removal of this pending record commit in one transaction. If an import fails first, the EventBridge-scheduled cleanup Lambda claims the durable record with a lease, scans the church catalog for references, then retries idempotent deletion. Referenced or malformed records are retained and logged; CloudWatch alarms surface deferred or blocked cleanup. These records have no TTL. The scan-based worker is intended for the current small catalog and can become expensive as the catalog grows; monitor cleanup alarms and review retained records in DynamoDB/CloudWatch.

The Nitro Lambda receives only `s3:PutObject` and `s3:DeleteObject` on `arn:aws:s3:::<media-bucket>/media/churches/*`. Its DynamoDB permissions are scoped to catalog, research, and cleanup tables. The separate scheduled cleanup Lambda receives `s3:DeleteObject` on the same media prefix and read/claim/delete permissions only on its cleanup table plus scan access to the church table. Production APIs continue through the uncached CloudFront behavior; no new request headers are needed. Do not log request bodies, authorization values, source contents, or image bytes.

The protected admin challenge workflow stores versioned date-keyed drafts and immutable published snapshots in the configured `daily-challenges` table. Public gameplay resolves the current Amsterdam date from the published snapshot and keeps answers server-side; a missing publication is generated and atomically frozen before play, preserving any manual draft. Church usage counts and latest dates are based on published schedules, not player activity. Production table provisioning and scoped Lambda permissions remain infrastructure-owner work; see [Architecture](../docs/ARCHITECTURE.md).

For local database setup and tests, see [Development](../docs/DEVELOPMENT.md). See the [root README](../README.md) for the project overview and [backend agent guidance](AGENTS.md) for implementation conventions.
