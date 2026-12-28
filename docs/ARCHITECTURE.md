# Architecture

This document separates the **target production architecture** from what is currently implemented. Checked-in Terraform and workflow configuration show intended/configured infrastructure, not proof that AWS resources have been provisioned or a production release is live.

## Target topology

```mermaid
flowchart LR
  subgraph Local["Local development"]
    BrowserLocal["Browser"] --> NuxtDev["Nuxt dev server<br/>Vue app + Nitro"]
    NuxtDev --> NitroLocal["Nitro API"]
    BrowserLocal -->|church media| Minio["MinIO<br/>local S3-compatible storage"]
    NitroLocal --> DynamoLocal["DynamoDB Local<br/>Docker Compose"]
  end

  subgraph Production["Target production"]
    Player["Player browser"] --> DNS["Route 53"]
    DNS --> CDN["CloudFront<br/>ACM TLS"]
    CDN -->|static routes and assets| S3["Private S3 static site"]
    CDN -->|/media/* via OAC| Media["Private S3 church media"]
    CDN -->|/maps/* via OAC<br/>ranges + immutable versions| Maps["Private S3 map archives"]
    CDN -->|/api/*, no cache| APIGW["API Gateway HTTP API"]
    APIGW --> Lambda["Nitro single AWS Lambda"]
    Lambda --> Repo["Server repository layer"]
    Repo --> Dynamo["DynamoDB<br/>on-demand"]
    Lambda -->|processed photo PutObject<br/>rollback DeleteObject| Media
    Lambda --> Logs["CloudWatch Logs"]

    Actions["GitHub Actions"] -->|OIDC| DeployRole["Scoped AWS deploy role"]
    MapActions["Manual map workflow<br/>protected publish job"] -->|separate OIDC| MapRole["Scoped map publisher"]
    DeployRole --> TF["Terraform apply<br/>approved plan"]
    DeployRole --> S3
    DeployRole --> CDN
    MapRole --> Maps
    TF --> AWS["AWS resources"]
    TF --> State["Pre-existing S3 Terraform state"]
  end
```

Local gameplay requires DynamoDB Local. The production diagram describes the target; the session table and permissions are defined in Terraform but are not yet provisioned in AWS.

## Responsibilities and boundaries

- **Nuxt/Vue frontend (`app/`):** pages, components, responsive presentation, map interaction, client-side draft state, and Dutch player-facing copy.
- **Game domain and provider contract (`app/game/`):** typed game/session/result contracts and an API-backed provider. `useDailyGame` consumes a `GameProvider` whose values may be synchronous or promises.
- **Existing provider operations:** `getDailyChallenge`, `startOrResumeGame`, `getCurrentChurch` (pre-reveal prompt only), `submitGuess`, `getRevealResult`, `advanceToNextRound`, and `getGameResult`. Keep these behind the provider rather than invoking mock logic from individual pages.
- **Nitro API (`server/api/`):** validates requests and performs game operations without trusting submitted scores, answer data, or client session state.
- **Repository (`server/repositories/`):** data access behind a small application-facing boundary. DynamoDB access belongs here or in its infrastructure utility, not in UI components.
- **Shared TypeScript contracts:** game contracts are in `app/game/models.ts`. Public church IDs are round identifiers, not catalog IDs; unrevealed answers are omitted.
- **Scoring and validation:** the server retrieves the correct church and uses Haversine distance and the existing exponential score curve. The browser does not calculate scores.

## Local gameplay API and sessions

`GET /api/daily` returns Amsterdam-day metadata and five safe prompts. `POST /api/game/start` creates or resumes a session; `GET /api/game` restores its safe view. `POST /api/game/guess` validates a guess and reveals that round; `POST /api/game/next` advances after reveal; `GET /api/game/result` returns completed results. Each mutation includes the expected round index as a concurrency precondition, not as authoritative state.

The server stores the private catalog IDs, round state, guesses and scores in a separate `game-sessions` DynamoDB table. Version-conditional writes prevent duplicate concurrent transitions. Sessions have a two-day TTL and are rejected after expiry or Amsterdam-day rollover even before DynamoDB removes them. A random bearer token is held in an HttpOnly, SameSite=Strict cookie, Secure in production or over HTTPS; it is never placed in a URL. LocalStorage holds only an unsubmitted marker, scoped to day and round. Each date uses a frozen challenge snapshot, whether manually published or automatically generated.

## Admin authentication boundary

`/admin` and `/admin/inloggen` are prerendered public shells. The admin layout requests `/api/admin/session` only after client hydration; static HTML and assets contain no private admin payload. OAuth start and callback use `/api/auth/google` and `/api/auth/callback`; logout is `POST /api/auth/logout`. Protected admin API handlers must call `requireAdmin(event)` from `server/utils/admin-auth.ts`; that helper verifies the sealed admin session, checks the current exact email allowlist, disables caching, and applies same-origin/CSRF checks to mutations.

Google sign-in uses `openid-client` with authorization code, PKCE S256, state, and nonce. The library verifies the OIDC response and ID-token signature, issuer, audience, and expiry. The application requires the verified Google email claim and exact match against `NUXT_ADMIN_EMAILS` at sign-in and on every protected request. No OAuth tokens are persisted. H3 seals the separate `kerkrader_admin` cookie with private runtime `NUXT_APP_SECRET`; configure at least 32 random characters, preferably 32 random bytes encoded as hex. The admin cookie is HttpOnly, Secure in production, SameSite=Lax and expires within eight hours. The anonymous `kerkrader_session` cookie and game APIs remain separate.

The configured production topology sends `/api/*` to Lambda without caching and forwards cookies, query strings, `Origin`, `X-CSRF-Token`, and `X-Photo-Metadata`. Static admin routes resolve to public S3 shells without server rendering or fetching private data. Production uses a separately provisioned Google OAuth client and an operator-populated Secrets Manager secret read on admin requests; the secret values are not Terraform inputs. See [Deployment](DEPLOYMENT.md). Live provisioning and verification remain operator work.

## Research integration API

The private `/api/integrations/research/*` API is a narrow alternative for local research clients; it does not reuse an admin session or proxy arbitrary admin requests. Human admins manage tokens through `/api/admin/integrations/research/tokens` using the regular session, same-origin, and CSRF checks. Each token is random, stored only as an HMAC digest using the server-only `NUXT_RESEARCH_TOKEN_PEPPER`, expires within 90 days, and carries only explicitly granted scopes: `churches:read`, `churches:create-draft`, `churches:update-draft`, `research:write`, and `media:import`. Tokens can be revoked immediately and rotated by issuing a replacement before revoking the old token; the token is returned only once.

Service reads cover draft, available, archived, and legacy catalog records through a restricted projection; mutations remain restricted to `draft` records. The endpoints expose only bounded search/read, draft creation, draft field updates, research metadata writes, and the scoped Commons photo import. They cannot change status, publish, archive, delete, manage users, access challenge APIs, or call a generic admin proxy. JSON request bodies are capped at 32 KiB (a supplied `Content-Length` is checked before reading). Reads scan at most 50 catalog items per page; duplicate checks are capped at 500 records and fail closed if the scan is incomplete. Exact normalized research identifier matches are rejected and name/nearby matches are returned as review flags. A larger catalog will require an indexed duplicate lookup before increasing this bound.

Mutations require a 16–128 character `idempotencyKey` in the JSON body (not a custom HTTP header). The payload hash, response, draft update/create, and success audit event commit atomically in DynamoDB. A matching retry within 24 hours returns the original response; reusing the key with a different payload is a conflict. Writes also require the expected draft version, and DynamoDB conditions require both `management.status = draft` and the expected version in the same transaction. This preserves draft-only behavior across concurrent human status changes. Distributed DynamoDB fixed-window limits are 60 reads and 10 writes per token per minute.

Successful requests and bounded failure samples (including authentication and rate-limit failures) write audit items with service identity when authenticated, action, target, time, outcome, and status code. The audit table retains them for 365 days. Neither request bodies, authorization values, tokens, nor source contents are logged. If a failure audit write itself fails, only sanitized action/outcome/status metadata is written to application logs; a successful read is not returned when its audit write fails. Research source URLs are validated and stored but never fetched; only the separately scoped media-import operation makes outbound requests.

The Commons import accepts only trusted HTTPS file/image hosts, pins vetted public IPv4 DNS answers, disables redirects, bounds response sizes/time/concurrency, and requires Commons API evidence for the exact source/image URLs, author, and CC0 1.0, CC BY 4.0, or CC BY-SA 4.0 licensing. It reuses the bounded Sharp processing and media-storage pipeline. Imported photos remain pending human review; the admin photo editor exposes source/license links and approval/rejection actions, and a pending/rejected primary photo cannot be published.

Production requests must arrive over direct TLS or through an explicitly enabled, trusted API Gateway Lambda ingress. CloudFront's API behavior is HTTPS-only, uses the uncached API policy, and forwards `Authorization`; API Gateway also uses HTTPS. Forwarded protocol headers are not trusted. Gateway throttling and Lambda concurrency limits bound aggregate admission, while each process caps token lookups before authentication. These application and Terraform changes do not mean production resources or policies have been applied. See [Development](DEVELOPMENT.md) for required ingress restrictions.

## Admin church catalog and media

The authenticated `/admin/kerken` UI lists, searches, filters, paginates, creates, edits, and archives catalog entries. Every admin API calls `requireAdmin(event)`; mutation requests also require same-origin and CSRF validation. Catalog writes use server-generated UUIDs, version-conditional DynamoDB updates, and status-to-`enabled` mapping (`available` is enabled; `draft` and `archived` are not). Existing seed IDs and media keys are projected as legacy records for compatibility. The list reports published challenge-date count and latest scheduled date for each church; this is not player activity analytics.

Admin catalog extensions live under a DynamoDB `management` map and are returned only from protected admin APIs. The public gameplay flow still projects only its established prompt and reveal fields. Newly available non-legacy churches require valid coordinates and a primary image with complete source, creator, license/permission, attribution, and accessible-description metadata. Active game sessions store a gameplay-only snapshot of each selected church, excluding admin catalog/photo metadata, so catalog edits, archival, and photo removal cannot change existing rounds. Older sessions without snapshots are lazily upgraded on first access.

### Church research contract

The AI1.03 integration should use the `ChurchResearchMetadata` and related TypeScript types in `app/game/models.ts`, through the existing protected church-management workflow. Research is stored under `management.research`, not in public game responses or gameplay snapshots. Records without it project an empty, unverified value; an update that omits `research` preserves existing metadata.

The contract contains an overall `verificationStatus` (`verified`, `unverified`, or `conflicting`), nullable OSM, Wikidata and Rijksmonument identifiers, a list of sources, and nullable retrieval and verification timestamps. Each identifier carries its value, verification status and optional provenance. OSM identifies a `node`, `way`, or `relation` and a positive decimal element ID; Wikidata uses a QID and Rijksmonument a positive decimal ID. IDs are strings, normalized before comparison. Sources contain an ID, kind, HTTP(S) URL, optional title, attribution and license, and retrieval timestamp. Optional field-level provenance links a catalog field or identifier to a source ID, retrieval and optional verification timestamps, and an optional note. Timestamps are ISO 8601 instants; source IDs must be unique and provenance must reference a source in the same record.

These are untrusted research claims, not automatically verified facts or permission to reuse source content. Admins must review uncertain information, source terms, attribution and licenses; absence of evidence must not imply verification. The server validates and bounds inputs and does not fetch source URLs. Exact normalized identifier matches, matching normalized names, and churches within 250 metres are surfaced for human review, never merged automatically. Flags are advisory rather than uniqueness guarantees; concurrent changes can require a refresh, and an unavailable duplicate scan is reported separately from an empty result.

## Daily challenge publication

The authenticated `/admin/uitdagingen` calendar stores date-keyed items in the private `daily-challenges` DynamoDB table. Each item has a draft/published state, optimistic version, five ordered church references, optional photo IDs, timestamps, and (after publication) an immutable snapshot of the prompt, reveal/scoring data, and selected thumbnail key. Draft writes require the expected version. Publication re-reads current catalog records, verifies five distinct available churches with valid coordinate ranges, non-empty clue/reveal text and an attributed usable photo, then uses a DynamoDB transaction to condition-check each church's availability/version and publish only if the expected draft version still matches. Published records are locked even for future dates. A stale write or concurrent publish receives a conflict.

Both `GET /api/daily` and `POST /api/game/start` resolve the same current-date published snapshot, use safe stable `round-1`…`round-5` prompt IDs, and preserve the existing public provider contract. The public API returns no catalog IDs, answer coordinates, church names, or historical descriptions before reveal. Every new game stores a separate gameplay-only snapshot for prompt, scoring, reveal, and resume. Pre-migration sessions without a snapshot keep the existing lazy catalog backfill behavior; this cannot reconstruct earlier catalog values that were never saved.

Drafts are private to authorized admin APIs and are ignored by public gameplay. Administrators may generate drafts for up to 90 dates, inspect and edit them, then explicitly confirm publication. Existing dates are skipped. Selection uses eligible catalog entries, schedule usage, geographic and difficulty variety and deterministic tie-breaking; small catalogs necessarily repeat. When today's publication is missing, the server generates and atomically persists a snapshot before responding. An existing manual draft is preserved separately, not silently published. A published snapshot is not replaced when catalog records are edited or archived. With fewer than five eligible churches or unavailable storage, gameplay returns a controlled availability error. The only snapshot exception for placeholder photos is the explicit local-mode fixture allowlist of the five stable seed IDs; non-local publishing requires finalized photo metadata. See [ADR-008](adr/008-daily-challenge-publication.md) for the persistence choice, fallback, usage semantics, and infrastructure-owner request.

The admin overview loads protected catalog and schedule aggregates after hydration. It reports Amsterdam dates, the next 30 days including today, and consecutive published coverage starting with today; a draft or missing date ends that coverage. A missing or draft date is an operational warning even though the transitional gameplay fallback may still serve it. Counts are read from the catalog and challenge tables, not from player sessions. The existing challenge-table and church-table read permissions and uncached `/api/*` routing remain prerequisites; no additional infrastructure is provisioned here.

Player counts, completion rates, scores, per-church distances, and dropout statistics are a future opportunity, not dashboard data. Sessions expire after two days and there is no analytics store, so they cannot provide durable statistics.

Photo uploads stream through the same-origin admin API with a 3 MiB body limit. Sharp validates the actual decoded JPEG/PNG/WebP format, dimensions and pixel count, applies orientation, and re-encodes metadata-free WebP original and thumbnail buffers before any S3 write. Each image gets a fresh opaque UUID prefix. The API accepts no object key from the browser; it writes only its generated `PutObject` keys. Remote imports persist a cleanup intent before writing objects and atomically remove it alongside the church/idempotency/audit commit. A scheduled worker leases remaining intents, checks church media references, retries idempotent deletion, and retains referenced records as blocked. Lease expiry makes worker crashes retryable; cleanup records are not subject to TTL. Photo removal only updates DynamoDB metadata; existing objects are retained to preserve session references. There is no presigned upload, raw-object staging, public raw upload, or browser-to-S3 CORS.

The Nitro AWS Lambda adapter receives API Gateway v2 base64 bodies. A supported Nitro runtime plugin restores those bodies to an exact `Buffer` before `localCall`; protected handlers read the bounded raw body through H3 rather than a Node stream iterator. The actual packaged Lambda upload regression verifies a 3 MiB synthetic body and stored WebP outputs.

Terraform configures the Nitro role for `s3:PutObject` and `s3:DeleteObject` only on the media bucket's `media/churches/*` objects, and a separately permissioned cleanup Lambda with delete-only access to that prefix. An EventBridge schedule invokes the worker every five minutes; CloudWatch metrics/alarms report deferred and blocked cleanup operations. Runtime configuration identifies the church, media-cleanup, and media-bucket resources. These are checked-in configuration only: production deployment, role application, media bucket permissions, DNS egress, and operational alerting still require verification. The scan-based worker can become expensive as the catalog and cleanup volume grow; monitor and revisit the lookup design before scaling.

Production uses Lambda IAM and `NUXT_MEDIA_BUCKET`, without static S3 credentials or an endpoint. The media bucket remains private with CloudFront OAC reads. These configuration and artifact checks do not verify a production deployment.

## Runtime configuration

Nuxt runtime config maps environment variables in `nuxt.config.ts`:

| Variable | Purpose | Current behavior |
| --- | --- | --- |
| `NUXT_AWS_REGION` / `AWS_REGION` | AWS SDK region | Defaults to `eu-west-1`. |
| `NUXT_DYNAMODB_ENDPOINT` / `DYNAMODB_ENDPOINT` | Optional DynamoDB endpoint | Local mode requires this to be set. |
| `NUXT_DYNAMODB_USE_LOCAL` / `DYNAMODB_USE_LOCAL` | Select local DynamoDB credentials | Only exact string `true` enables local mode. |
| `NUXT_DYNAMODB_CHURCHES_TABLE` / `DYNAMODB_CHURCHES_TABLE` | Churches table name | Defaults to `churches`. |
| `NUXT_DYNAMODB_SESSIONS_TABLE` / `DYNAMODB_SESSIONS_TABLE` | Sessions table name | Defaults to `game-sessions`. |
| `NUXT_DYNAMODB_CHALLENGES_TABLE` / `DYNAMODB_CHALLENGES_TABLE` | Date-keyed challenge table name | Defaults to `daily-challenges`; private draft/published items, no TTL. |
| `NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE` | Private service token, rate-limit, idempotency, and audit records | Defaults to `research-integrations`; DynamoDB TTL uses `expiresAt`. |
| `NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE` | Durable pending media cleanup operations | Defaults to `media-cleanups`; intentionally has no TTL. |
| `NUXT_RESEARCH_TOKEN_PEPPER` | HMAC key used to hash research service tokens | Server-only protected secret; at least 32 characters and required for the integration API and token issuance. Rotating it invalidates every token. |
| `NUXT_MEDIA_BUCKET` | Private media bucket name for server-side media writes | Local uses `church-media`; production Terraform scopes Nitro writes/deletes and cleanup deletes to `media/churches/*`. |
| `NUXT_MEDIA_ENDPOINT` | Optional S3-compatible endpoint | Local MinIO uses `http://localhost:9000`; leave unset in production. |
| `NUXT_MEDIA_USE_LOCAL` | Enable path-style MinIO access and local-only credentials | Set to `true` only for local development; production uses the Lambda IAM role. |
| `NUXT_MEDIA_ACCESS_KEY` / `NUXT_MEDIA_SECRET_KEY` | Local MinIO credentials | Server-only; the local example inherits development values from `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`. Do not set these in AWS. |
| `NUXT_PUBLIC_MEDIA_BASE_URL` | Browser-visible media URL prefix | Local uses `http://localhost:9000/church-media`; production uses the site origin. |
| `NUXT_APP_URL` | Canonical origin for OAuth callback and same-origin mutation checks | Local defaults to `http://localhost:3000`; production is `https://kerkrader.nl`. |
| `NUXT_APP_SECRET` | Private H3 sealed-session password for admin authentication | Must be at least 32 characters; use a stable random 32-byte value encoded as hex. |
| `NUXT_OAUTH_GOOGLE_CLIENT_ID` / `NUXT_OAUTH_GOOGLE_CLIENT_SECRET` | Server-only Google OIDC client credentials | Required only when admin sign-in is used. |
| `NUXT_ADMIN_EMAILS` | Comma-separated exact normalized administrator emails | Missing or empty means no admin is authorized. |
| `NUXT_ADMIN_SECRET_ID` | Production Secrets Manager secret ARN | When set, admin requests fetch the private session secret, Google credentials, and allowlist from the secret; values are cached for at most five minutes. |

`.env.example` provides local values and development-only MinIO credentials. The frontend appends relative media keys to the public base URL; production reads go through CloudFront and local requests use MinIO's path-style bucket URL. The server uses the AWS SDK S3 client only for bounded processed-photo writes and rollback deletion. It creates a shared client at module initialization; local static keys are only enabled by the explicit local-mode flag. Production uses the AWS SDK's IAM credential provider chain.

The photo viewer loads only the current authorized prompt's media. Future-round preloading is deferred because the public game contract does not supply future image keys without revealing prompt information.

Gameplay uses the MapLibre renderer and the version-checked active PMTiles manifest at `/maps/manifests/active.json` in production. Local development uses a configured direct URL to the range-enabled archive. The optional glyph URL is separately configured; when glyphs are absent, text layers are omitted while geographic layers remain available. On archive, manifest, or renderer errors, the game displays a Dutch retry message and keeps coordinate entry available; there is no alternate gameplay map.

The isolated Netherlands OSM vector-tile profile and source-layer contract are documented in [Cartography](CARTOGRAPHY.md). A separate manually dispatched workflow builds/validates the PMTiles artifact and may publish immutable versions plus a short-cache active pointer to a private S3 map origin through the existing CloudFront distribution. Generation-only runs have no AWS permissions; the publisher uses a separate protected-environment OIDC role. The archive is not bundled into frontend releases and contains public OSM-derived geography only; it is not a source of game church records or answer data. Leaflet remains a dependency only for the admin church coordinate picker, not gameplay.

## Local and production data configuration

- **Local:** Docker Compose runs DynamoDB Local on `http://localhost:8000` and MinIO's S3-compatible API on `http://localhost:9000`, each with persistent named storage. `npm run db:init` idempotently creates the churches, sessions, and daily-challenges tables and enables session TTL; `npm run db:seed` upserts the five local records.
- **Production target:** Terraform defines churches, game sessions, daily challenges, research integration records, and media cleanup intents, plus the private media bucket. Session and research records use TTL; cleanup intents have no TTL. The challenge table uses a String `id` partition key, on-demand billing, and no TTL or secondary index. Runtime IAM is scoped to repository operations: transaction constituent actions such as `PutItem`, `DeleteItem`, and `ConditionCheckItem` are authorized on their respective table ARNs rather than through a `TransactWriteItems` IAM action. The Nitro role has only required scoped media object writes and rollback deletes; a separate cleanup role can delete generated keys only under the church-media prefix. Production provisioning, protected runtime secrets, and legally reviewed content are still required.
- **Media object keys:** store relative keys such as `media/churches/{opaque-id}/original.webp` and `media/churches/{opaque-id}/thumbnail.webp` in church records, not absolute image URLs. The opaque ID must not encode a church, location, or challenge answer. Do not put answer-identifying values in object metadata. The frontend deployment bucket and workflow are not media upload mechanisms.
- **Uploads:** authorized admins upload photos through the same-origin API. Only processed WebP objects are written. Photo metadata removal does not delete media objects because active game sessions may still reference them. The Terraform-managed frontend deployment role has no media object write/delete actions; the Lambda role has the two scoped object actions described in [Development](DEVELOPMENT.md).

## Deployment boundaries

Terraform under `infra/` describes API Gateway HTTP API to one Nitro Lambda, separate private S3 static, media, and map origins, CloudFront routing (`/media/*`, `/maps/*`, and `/api/*`), Route 53, and ACM in `us-east-1`. The normal frontend release workflow publishes only the static-site bucket. The separate manual map workflow generates without AWS privileges, then uses a dedicated protected-environment OIDC role for explicit publication or rollback. The ordinary deployment role manages infrastructure but has no object-level map access. See [Deployment](DEPLOYMENT.md) and [Cartography](CARTOGRAPHY.md). Terraform state uses a separately bootstrapped S3 bucket.

These are configured deployment artifacts only. Do not infer that production is deployed or modify/provision live resources without explicit authorization.

## Verified implementation snapshot

- **Implemented:** API-backed local game, server-authoritative sessions and scoring, gameplay snapshots, local seed/init scripts, protected church catalog APIs and admin UI, bounded sanitized MinIO photo management, relative media keys, a separate scoped research integration API, and local integration tests.
- **Implemented in application code:** date calendar, private optimistic drafts, locked published snapshots, server-authoritative game selection, generation, dashboard, and published-schedule usage counts. These counts are not player analytics.
- **Configured but not production-verified:** challenge and research tables, scoped Lambda and deployment-role permissions, protected admin secret reference, private media writes, and CloudFront API/header and admin-route behavior.
- **Not verified:** live AWS resource provisioning, production deployment, production content and research-token provisioning, and runtime behavior after deployment.

The provisional exponential score curve is capped at 1,000 per round. The five local seed records repeat as a small catalog.

