# Architecture

This document separates the **target production architecture** from what is currently implemented. Checked-in Terraform and workflow configuration show intended/configured infrastructure, not proof that AWS resources have been provisioned or a production release is live.

## Target topology

```mermaid
flowchart LR
  subgraph Local["Local development"]
    BrowserLocal["Browser"] --> NuxtDev["Nuxt dev server<br/>Vue app + Nitro"]
    NuxtDev --> Mock["mockGameProvider<br/>(current playable flow)"]
    BrowserLocal -->|church media| Minio["MinIO<br/>local S3-compatible storage"]
    NuxtDev -->|future server-backed provider| NitroLocal["Nitro API"]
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

The local database is optional for the present mock gameplay. It supports the DynamoDB integration test and backend scaffolding. The production diagram describes the configured target; the current frontend does not use a production game API.

## Responsibilities and boundaries

- **Nuxt/Vue frontend (`app/`):** pages, components, responsive presentation, map interaction, client-side draft state, and Dutch player-facing copy.
- **Game domain and provider contract (`app/game/`):** typed game/session/result contracts, date and geometry helpers, session validation, and the current mock provider. `useDailyGame` consumes a `GameProvider` whose values may be synchronous or promises.
- **Existing provider operations:** `getDailyChallenge`, `startOrResumeGame`, `getCurrentChurch` (pre-reveal prompt only), `submitGuess`, `getRevealResult`, `advanceToNextRound`, and `getGameResult`. Keep these behind the provider rather than invoking mock logic from individual pages.
- **Nitro API (`server/api/`):** target boundary for request validation and game operations. Server handlers must not trust submitted scores, answer data, or client session state.
- **Repository (`server/repositories/`):** data access behind a small application-facing boundary. DynamoDB access belongs here or in its infrastructure utility, not in UI components.
- **Shared TypeScript contracts:** the existing game contracts are in `app/game/models.ts`. A future client/server provider should share typed request/response semantics without exposing unrevealed answers. There is not yet a separate shared package or a production client provider.
- **Scoring and validation:** the target is server-authoritative answer checking and score calculation. Currently `app/game/mockProvider.ts` contains the answer data and computes score in the browser; `server/api/guess.post.ts` is a placeholder.

## Runtime configuration

Nuxt runtime config maps environment variables in `nuxt.config.ts`:

| Variable | Purpose | Current behavior |
| --- | --- | --- |
| `NUXT_AWS_REGION` / `AWS_REGION` | AWS SDK region | Defaults to `eu-west-1`. |
| `NUXT_DYNAMODB_ENDPOINT` / `DYNAMODB_ENDPOINT` | Optional DynamoDB endpoint | Local mode requires this to be set. |
| `NUXT_DYNAMODB_USE_LOCAL` / `DYNAMODB_USE_LOCAL` | Select local DynamoDB credentials | Only exact string `true` enables local mode. |
| `NUXT_DYNAMODB_CHURCHES_TABLE` / `DYNAMODB_CHURCHES_TABLE` | Churches table name | Defaults to `churches`. |
| `NUXT_MEDIA_BUCKET` | Private media bucket name for server-side runtime configuration | Local value is in `.env.example`; no current backend operation reads media objects. |
| `NUXT_PUBLIC_MEDIA_BASE_URL` | Browser-visible media URL prefix | Local uses `http://localhost:9000/church-media`; production uses the site origin. |

`.env.example` provides local values and development-only MinIO credentials. The frontend appends relative media keys to the public base URL; production requests go through CloudFront and local requests use MinIO's path-style bucket URL. No server-side S3 operation exists yet, so there is no S3 SDK client, S3 endpoint/credential runtime setting, or Lambda S3 permission. Add those only with a real backend operation; use AWS IAM authentication in production and local-only credentials for MinIO if that boundary is introduced.

Map tile URL and attribution are build-time `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` values. Both must match the selected provider's usage and attribution terms. The current default is Esri World Imagery and is not a guarantee of unrestricted production use.

## Local and production data configuration

- **Local:** Docker Compose runs DynamoDB Local on `http://localhost:8000` and MinIO's S3-compatible API on `http://localhost:9000`, each with persistent named storage. MinIO idempotently initializes the `church-media` bucket and enables local anonymous reads for browser display. `npm run db:init` creates the `churches` table if needed. The current mock game works without either service.
- **Production target:** Terraform defines an on-demand DynamoDB table, a dedicated private media bucket, and a CloudFront `/media/*` behavior using OAC. Lambda uses its execution role for DynamoDB only; the current repository includes a basic church get/put repository, not a complete game/session data model or server-side media operation.
- **Media object keys:** store relative keys such as `media/churches/{opaque-id}/original.webp` and `media/churches/{opaque-id}/thumbnail.webp` in church records, not absolute image URLs. The opaque ID must not encode a church, location, or challenge answer. Do not put answer-identifying values in object metadata. The frontend deployment bucket and workflow are not media upload mechanisms.
- **Uploads:** local sample media can be uploaded through the MinIO console; production uploads require a separately authorized operator identity with object-level permissions scoped to the media bucket. The Terraform-managed frontend deployment role can manage media-bucket configuration but has no object write/delete actions. See [Development](DEVELOPMENT.md) for the upload workflow.

## Deployment boundaries

Terraform under `infra/` describes API Gateway HTTP API to one Nitro Lambda, separate private S3 static and media origins, CloudFront routing (`/media/*` to media and `/api/*` to API Gateway), Route 53, and ACM in `us-east-1`. GitHub Actions uses OIDC to obtain AWS credentials, builds Lambda and static artifacts, plans in one job, then applies that plan and publishes the frontend in a separate job. Terraform state uses a separately bootstrapped S3 bucket.

These are configured deployment artifacts only. Do not infer that production is deployed or modify/provision live resources without explicit authorization. The current API is incomplete and the current UI still defaults to the mock provider.

## Verified implementation snapshot

- **Implemented:** Nuxt app and map; typed mock provider; local daily session persistence; relative church media keys and URL resolution; Nitro route files; DynamoDB client, basic church repository, local initializer and integration test; Docker Compose with persistent MinIO; Terraform definitions for separate static/media buckets and CloudFront routing; CI validation and a production deployment workflow.
- **Incomplete:** `server/api/guess.post.ts` returns a placeholder; `server/api/daily.get.ts` returns a date rather than a challenge; no server-authoritative scoring or complete session repository exists; frontend is not integrated with these endpoints.
- **Not verified:** live AWS resource provisioning, production deployment, production data, and runtime behavior after deployment.

The current browser mock uses Haversine distance and a provisional exponential score curve capped at 1,000 per round. Progress, including an unsubmitted marker, is saved under a versioned LocalStorage key and validated on restore; invalid or earlier Amsterdam-day sessions are discarded. The five mock churches rotate deterministically by date but repeat as a small catalog.

