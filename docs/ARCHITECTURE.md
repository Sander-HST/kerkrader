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
    CDN -->|/api/*, no cache| APIGW["API Gateway HTTP API"]
    APIGW --> Lambda["Nitro single AWS Lambda"]
    Lambda --> Repo["Server repository layer"]
    Repo --> Dynamo["DynamoDB<br/>on-demand"]
    Lambda --> Logs["CloudWatch Logs"]

    Actions["GitHub Actions"] -->|OIDC| DeployRole["Scoped AWS deploy role"]
    DeployRole --> TF["Terraform apply<br/>approved plan"]
    DeployRole --> S3
    DeployRole --> CDN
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

The server stores the private catalog IDs, round state, guesses and scores in a separate `game-sessions` DynamoDB table. Version-conditional writes prevent duplicate concurrent transitions. Sessions have a two-day TTL and are rejected after expiry or Amsterdam-day rollover even before DynamoDB removes them. A random bearer token is held in an HttpOnly, SameSite=Strict cookie, Secure in production or over HTTPS; it is never placed in a URL. LocalStorage holds only an unsubmitted marker, scoped to day and round. The five seeded records rotate deterministically and repeat; catalog changes during a day may change newly created challenges.

## Admin authentication boundary

`/admin` and `/admin/inloggen` are prerendered public shells. The admin layout requests `/api/admin/session` only after client hydration; static HTML and assets contain no private admin payload. OAuth start and callback use `/api/auth/google` and `/api/auth/callback`; logout is `POST /api/auth/logout`. Protected admin API handlers must call `requireAdmin(event)` from `server/utils/admin-auth.ts`; that helper verifies the sealed admin session, checks the current exact email allowlist, disables caching, and applies same-origin/CSRF checks to mutations.

Google sign-in uses `openid-client` with authorization code, PKCE S256, state, and nonce. The library verifies the OIDC response and ID-token signature, issuer, audience, and expiry. The application requires the verified Google email claim and exact match against `NUXT_ADMIN_EMAILS` at sign-in and on every protected request. No OAuth tokens are persisted. H3 seals the separate `kerkrader_admin` cookie with private runtime `NUXT_APP_SECRET`; configure at least 32 random characters, preferably 32 random bytes encoded as hex. The admin cookie is HttpOnly, Secure in production, SameSite=Lax and expires within eight hours. The anonymous `kerkrader_session` cookie and game APIs remain separate.

The configured production topology must continue to send `/api/*` to Lambda without caching and forward cookies, query strings, and `Origin`. The existing CloudFront API cache and origin-request policies provide those behaviors. Static `/admin` routes must resolve to their public S3 shell without server rendering or fetching private data. Production Lambda runtime variables and separate Google OAuth clients are documented in [Development](DEVELOPMENT.md); provisioning/configuring them is an infrastructure-owner follow-up, not part of this application change.

## Runtime configuration

Nuxt runtime config maps environment variables in `nuxt.config.ts`:

| Variable | Purpose | Current behavior |
| --- | --- | --- |
| `NUXT_AWS_REGION` / `AWS_REGION` | AWS SDK region | Defaults to `eu-west-1`. |
| `NUXT_DYNAMODB_ENDPOINT` / `DYNAMODB_ENDPOINT` | Optional DynamoDB endpoint | Local mode requires this to be set. |
| `NUXT_DYNAMODB_USE_LOCAL` / `DYNAMODB_USE_LOCAL` | Select local DynamoDB credentials | Only exact string `true` enables local mode. |
| `NUXT_DYNAMODB_CHURCHES_TABLE` / `DYNAMODB_CHURCHES_TABLE` | Churches table name | Defaults to `churches`. |
| `NUXT_DYNAMODB_SESSIONS_TABLE` / `DYNAMODB_SESSIONS_TABLE` | Sessions table name | Defaults to `game-sessions`. |
| `NUXT_MEDIA_BUCKET` | Private media bucket name for server-side runtime configuration | Local value is in `.env.example`; no current backend operation reads media objects. |
| `NUXT_PUBLIC_MEDIA_BASE_URL` | Browser-visible media URL prefix | Local uses `http://localhost:9000/church-media`; production uses the site origin. |
| `NUXT_APP_URL` | Canonical origin for OAuth callback and same-origin mutation checks | Local defaults to `http://localhost:3000`; production is `https://kerkrader.nl`. |
| `NUXT_APP_SECRET` | Private H3 sealed-session password for admin authentication | Must be at least 32 characters; use a stable random 32-byte value encoded as hex. |
| `NUXT_OAUTH_GOOGLE_CLIENT_ID` / `NUXT_OAUTH_GOOGLE_CLIENT_SECRET` | Server-only Google OIDC client credentials | Required only when admin sign-in is used. |
| `NUXT_ADMIN_EMAILS` | Comma-separated exact normalized administrator emails | Missing or empty means no admin is authorized. |

`.env.example` provides local values and development-only MinIO credentials. The frontend appends relative media keys to the public base URL; production requests go through CloudFront and local requests use MinIO's path-style bucket URL. No server-side S3 operation exists yet, so there is no S3 SDK client, S3 endpoint/credential runtime setting, or Lambda S3 permission. Add those only with a real backend operation; use AWS IAM authentication in production and local-only credentials for MinIO if that boundary is introduced.

The photo viewer loads only the current authorized prompt's media. Future-round preloading is deferred because the public game contract does not supply future image keys without revealing prompt information.

Map tile URL and attribution are build-time `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` values. Both must match the selected provider's usage and attribution terms. The current default is Esri World Imagery and is not a guarantee of unrestricted production use.

The isolated Netherlands OSM vector-tile profile and source-layer contract are documented in [Cartography](CARTOGRAPHY.md). They produce a public PMTiles artifact but are not wired into gameplay, Nuxt assets, Terraform, or deployment; the current map remains Esri imagery. The archive contains public OSM-derived geography only and is not a source of game church records or answer data.

## Local and production data configuration

- **Local:** Docker Compose runs DynamoDB Local on `http://localhost:8000` and MinIO's S3-compatible API on `http://localhost:9000`, each with persistent named storage. `npm run db:init` creates the churches and sessions tables and enables session TTL; `npm run db:seed` upserts the five local records.
- **Production target:** Terraform defines the church and game-sessions tables, session TTL, scoped Lambda read/write access, and private media bucket. Production provisioning and content are still required. No server-side media operation exists.
- **Media object keys:** store relative keys such as `media/churches/{opaque-id}/original.webp` and `media/churches/{opaque-id}/thumbnail.webp` in church records, not absolute image URLs. The opaque ID must not encode a church, location, or challenge answer. Do not put answer-identifying values in object metadata. The frontend deployment bucket and workflow are not media upload mechanisms.
- **Uploads:** local sample media can be uploaded through the MinIO console; production uploads require a separately authorized operator identity with object-level permissions scoped to the media bucket. The Terraform-managed frontend deployment role can manage media-bucket configuration but has no object write/delete actions. See [Development](DEVELOPMENT.md) for the upload workflow.

## Deployment boundaries

Terraform under `infra/` describes API Gateway HTTP API to one Nitro Lambda, separate private S3 static and media origins, CloudFront routing (`/media/*` to media and `/api/*` to API Gateway), Route 53, and ACM in `us-east-1`. GitHub Actions accepts only an explicitly selected version on its matching release branch, validates the commit, uses OIDC to obtain AWS credentials, builds Lambda and static artifacts, plans in one job, then applies that exact saved plan and publishes the frontend in a separate job. The plan and matching build outputs are transferred via the private state bucket. See [Deployment](DEPLOYMENT.md). Terraform state uses a separately bootstrapped S3 bucket.

These are configured deployment artifacts only. Do not infer that production is deployed or modify/provision live resources without explicit authorization.

## Verified implementation snapshot

- **Implemented:** API-backed local game, server-authoritative sessions and scoring, local seed/init scripts, relative media keys, and DynamoDB Local integration tests.
- **Incomplete:** production content, provisioning, and deployment verification.
- **Not verified:** live AWS resource provisioning, production deployment, production data, and runtime behavior after deployment.

The provisional exponential score curve is capped at 1,000 per round. Five local seed records rotate deterministically by date but repeat as a small catalog.

