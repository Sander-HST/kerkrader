# Development

## Prerequisites

- Node.js 26.14.0 and npm 12.2.3, pinned in `package.json` under `engines`. Use a Node version manager to select Node 26.14.0 and ensure npm 12.2.3 is first on `PATH`.
- Docker with the Compose plugin for DynamoDB Local and its integration test.
- Terraform 1.17.x only when validating infrastructure locally; CI uses 1.17.3.

## Install and configure

From the repository root:

```powershell
node --version
npm --version
npm run check:toolchain
npm ci
git diff --exit-code -- package-lock.json
```

The check prints the selected versions and fails with guidance on a mismatch. It also runs during normal npm installs; do not bypass it with `--ignore-scripts`. CI checks the toolchain before `npm ci` and verifies that the lockfile did not change on Linux and Windows. Copilot setup selects the Node version from `package.json` and checks npm; if setup fails, agents must fix their environment before dependency work. If the selected Node distribution includes a different npm version, install the pinned npm version and ensure it takes precedence on `PATH`.

## Dependency updates and branch reconciliation

- For normal work, use the clean-install commands above. Do not regenerate `package-lock.json` if dependencies are unchanged, and do not use `--force`, `--legacy-peer-deps`, or audit fixes to make an install pass.
- For an intentional dependency change, coordinate ownership with other agents, switch to the pinned toolchain, and use the appropriate `npm install` command for the requested package change. Review both manifest and lockfile diffs for unintended upgrades or metadata churn; preserve unrelated locked versions and required peer entries, including `node_modules/@devframes/agentic/node_modules/crossws`. Run `npm ci` and confirm it leaves the reviewed lockfile unchanged before committing both files.
- When reconciling a stale feature branch after main changes, first integrate current main with the maintainer's approval and preserve all intended manifest changes from both sides. If the branch has no dependency changes, retain main's current lockfile instead of regenerating it. If both sides changed dependencies, resolve the manifests deliberately, reconcile the lockfile using the pinned toolchain, review the complete diff against both parents, and retain necessary peer placements. Never accept a stale conflicting lockfile merely to resolve a conflict. Run the clean-install commands and relevant tests; use a normal corrective commit, not a force push.
- If `npm ci` reports a missing lockfile entry, verify the toolchain and branch ancestry first. Reconcile against current main and the intended manifests; do not fall back to `npm install` in CI. Review any necessary lockfile-only repair for unrelated changes, then repeat the clean install on Linux and Windows.

The local `dev`, `db:init`, `db:seed`, and `test:db` commands explicitly load `.env.example` first and `.env` second, if present; process environment variables take precedence. Copy `.env.example` to `.env` only when overriding local defaults. The example selects local mode, points DynamoDB at `http://localhost:8000`, and names the tables `churches`, `game-sessions`, and `daily-challenges`. It contains no credentials for AWS. Keep real secrets and local `.env` files untracked. The optional `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` values apply only to the separate admin church-location editor.

The same file configures local media storage: `NUXT_MEDIA_BUCKET=church-media`, `NUXT_MEDIA_ENDPOINT=http://localhost:9000`, `NUXT_MEDIA_USE_LOCAL=true`, and the browser base URL (`http://localhost:9000/church-media`). Development-only MinIO credentials are read from `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`. They are for local MinIO only; do not reuse them in AWS or expose them through public runtime configuration. The development server refuses to initialize media storage unless local mode is explicitly enabled, preventing accidental AWS access from local development. No AWS account is needed for local storage.

## Admin sign-in

Admin routes are a public static shell; identity and protected responses are loaded only from Nitro API routes after hydration. Local gameplay keeps using its separate `kerkrader_session` cookie.

Admin authentication uses `openid-client` for Google's OpenID Connect authorization-code flow. It requests only `openid email profile`; the library validates the authorization response, state, PKCE verifier, ID-token signature, issuer, audience, expiry, and nonce. The server additionally requires `email_verified === true`, normalizes the verified email, and compares it to the exact comma-separated `NUXT_ADMIN_EMAILS` allowlist on sign-in and every admin API request. An empty allowlist denies all access.

Configure local admin sign-in in the untracked `.env` file:

| Variable | Local value |
| --- | --- |
| `NUXT_APP_URL` | `http://localhost:3000` |
| `NUXT_APP_SECRET` | A private random secret of at least 32 characters; use 32 random bytes encoded as hex. |
| `NUXT_OAUTH_GOOGLE_CLIENT_ID` | The client ID from the local Google OAuth client. |
| `NUXT_OAUTH_GOOGLE_CLIENT_SECRET` | The secret from the local Google OAuth client. |
| `NUXT_ADMIN_EMAILS` | The exact administrator email address or addresses, separated by commas. Do not use domain wildcards. |

For example, generate a local secret with `openssl rand -hex 32`. The checked-in `.env.example` leaves all credentials and the allowlist blank. Never place a real email address or OAuth credential in tracked files. Nuxt keeps `appSecret` in private runtime configuration; `server/utils/admin-auth.ts` passes it to H3's sealed session cookie. Nuxt's generated app secret is 32 random bytes (64 hex characters), and H3 requires at least 32 password characters for session sealing. Configure the same stable secret for all instances of an environment.

In Google Cloud Console, create a separate OAuth client of type **Web application** for local development and production. Add the exact authorized redirect URI `http://localhost:3000/api/auth/callback` to the local client and `https://kerkrader.nl/api/auth/callback` to the production client. Keep both client secrets in the appropriate untracked local environment or server runtime configuration, never in source control. The callback and sign-in endpoints remain under `/api/auth/*`.

`NUXT_APP_SECRET`, OAuth credentials, and `NUXT_ADMIN_EMAILS` are not required to build the static shell or Lambda artifact. Authentication fails closed when the session secret or Google credentials are missing. Admin cookies are encrypted and HttpOnly, Secure in production, SameSite=Lax, limited to eight hours, and distinct from the anonymous game cookie. Mutating admin requests, including logout, require the exact configured same-origin `Origin` and the session's CSRF token.

Production integration is not included in application code changes. The infrastructure owner must provide `NUXT_APP_SECRET`, `NUXT_APP_URL=https://kerkrader.nl`, both Google client variables, and `NUXT_ADMIN_EMAILS` to the Nitro Lambda at runtime using protected configuration. Keep `/api/*` routed to Lambda with caching disabled; forward cookies, query strings, `Origin`, `X-CSRF-Token`, and `X-Photo-Metadata`. The current CloudFront API origin-request policy forwards cookies, query strings, `Origin`, and `Content-Type`, but does not yet forward `X-CSRF-Token` or `X-Photo-Metadata`; add both headers before production admin mutations can work. Public static routing must serve the generated admin shells, including direct navigation and refresh of `/admin/kerken/<id>` without exposing private data. Dynamic church IDs cannot all be prerendered; a suitable static fallback/rewrite and its behavior remain to be designed and verified by the infrastructure owner. No Terraform or live AWS configuration is changed here.

## Start the local database and app

```powershell
docker compose up -d
npm run db:init
npm run db:seed
npm run dev
```

Open `http://localhost:3000` and sign in to the admin portal, then use **Kerken** to create and edit records and manage photos. Use **Uitdagingen** to choose a current/future date, save a draft with five ordered church references, preview it, validate and publish it. Published dates are immutable; unpublished drafts use optimistic versions. The photo picker supports drag-and-drop and multiple files; source, creator, license or permission, attribution, and accessible description are required. The browser accepts JPEG, PNG, and WebP source files up to 40 MiB, applies orientation, scales the longest side to at most 2560 pixels without upscaling, and compresses to WebP below the existing 3 MiB upload limit. The server independently checks the decoded dimensions and actual format, re-encodes WebP original and thumbnail files, and strips image metadata before storage. New catalog records are drafts until they have a primary credited photo and valid coordinates. Seed records retain their existing IDs and placeholder media behavior; placeholder challenge publication is restricted to these local fixtures.

Uploads stream through the same-origin authenticated Nitro API; the browser never writes to MinIO directly. The request size is bounded while streaming so the raw payload stays below the Lambda synchronous invocation limit after API Gateway encoding. No raw image is stored or made public. Local MinIO initializes the `church-media` bucket and enables anonymous downloads for processed game media; keep this behavior local only. Admin API metadata and mutations require the authorized session, same-origin request, and CSRF token. Browser uploads are same-origin, so no MinIO CORS rule is required.

Processed keys are `media/churches/{opaque-uuid}/original.webp` and `media/churches/{opaque-uuid}/thumbnail.webp`. Each upload gets a fresh random UUID prefix; names, addresses, coordinates, answers, and source metadata never appear in object keys or S3 object metadata. Reordering or removing a photo updates catalog metadata only; existing objects are retained because active game sessions may still reference them.

To verify persistence, upload a photo through the admin UI, restart MinIO with `docker compose restart minio`, then reload the admin page and game. `docker compose down` retains named volumes; do not add `-v` if you want to keep local data. Gameplay and admin integration tests require DynamoDB Local and MinIO.

`npm run db:init` creates the `daily-challenges` table idempotently; it does not erase existing drafts or publications. The table uses a string `id` partition key, with no TTL or secondary index. Local seed data has no scheduled challenge by default, so the first daily request generates and persists a challenge. If an unpublished draft exists for that day, it is retained separately and is not published automatically.

In **Uitdagingen**, generate one date or a range of at most 90 days. Existing drafts and published dates are skipped; review and edit generated drafts before selecting them and confirming bulk publication. A date remains locked once published. The calendar API reports the publication source for downstream admin status; an absent calendar entry represents a missing date.

The initializer and seed script require explicit local mode and a loopback HTTP endpoint. The npm commands supply these from the local example configuration by default; direct script invocation must provide them explicitly. The seed upserts five stable IDs and does not delete other records. The initializer also creates the `game-sessions` table and enables TTL. Sessions expire after two days or at the next Amsterdam day; the HttpOnly cookie contains the bearer credential. In development, the `NUXT_PUBLIC_DEV_GAME_RESET_ENABLED` feature flag enables **Opnieuw beginnen (ontwikkeling)** on the landing and results pages. The local example sets it to `true`; set it to `false` in `.env` and restart the development server to disable the control and endpoint. Reset clears the browser's session cookie and draft. The endpoint also requires development mode and a loopback DynamoDB Local endpoint; it does not delete church records, media, or the abandoned session, which expires via TTL. Old browser-only mock progress is discarded rather than imported as authoritative state.

Compose runs a short root-owned initialization service to make the named data directory writable by DynamoDB Local's unprivileged user. It does not remove existing data. MinIO data is stored in its own named volume.

The local MinIO services use a digest-pinned public Chainguard image containing both `minio` and `mc`. The MinIO server runs as root in its container so it can use existing volumes created by the previous image; this is only for local development.

## Production media management prerequisites

The admin API performs a bounded upload through the existing API Gateway and Nitro Lambda; it does not use presigned URLs, a staging bucket, browser-to-S3 CORS, or a separately credentialed uploader. Production photos must continue to be stored in the private media bucket and read through CloudFront `/media/*` with OAC. The frontend deployment identity must not write or delete media.

Before enabling production catalog mutations, the infrastructure owner must:

1. Add `s3:PutObject` and `s3:DeleteObject` to the Nitro Lambda role, scoped only to `arn:aws:s3:::<media-bucket>/media/churches/*`. Delete is used solely to roll back newly attempted original/thumbnail writes when a partial S3 operation or conditional DynamoDB update fails. Photo removal from the catalog does not delete the object. The handler needs no `s3:GetObject`, `s3:ListBucket`, ACL, bucket-management, or staging-bucket permission.
2. Keep the existing private media bucket, public-access block, CloudFront OAC read path, and `NUXT_MEDIA_BUCKET` Lambda value. Production must leave `NUXT_MEDIA_USE_LOCAL` false and must not set an S3 endpoint or static access keys; the AWS SDK uses the Lambda execution role.
3. Update the CloudFront `/api/*` origin-request policy to forward `X-CSRF-Token` and `X-Photo-Metadata` in addition to its current cookies, query strings, `Origin`, and `Content-Type`. Keep API caching disabled and the required write methods enabled. The upload uses `Content-Type`; the body is streamed and size-limited in Nitro even if `Content-Length` is absent.
4. Ensure access/application logs do not record request bodies or the `X-Photo-Metadata` header. The header carries legal attribution and accessible descriptions; application error logs intentionally contain no request fields, photo metadata, or object keys.

The handler limits raw uploads to 3 MiB, keeping their base64-encoded API Gateway/Lambda invocation payload below the synchronous Lambda request limit. Native image processing uses Sharp 0.35.6, whose Node engine requirement is `>=20.9.0`; its Linux x64 build is included by the existing `aws-lambda` deployment target. Verify the bundled native module with `npm run build:lambda` before deployment. The repository currently targets `nodejs22.x` and the default Lambda x86_64 architecture. These are documented prerequisites only; no Terraform, IAM, CloudFront, or live AWS changes are included.

## Tests and checks

The isolated local MCP proof of concept and its stdio protocol test are documented in
[Local MCP proof of concept](MCP_LOCAL_POC.md). Run its focused test with
`npm run test:mcp`; the test does not connect to ChatGPT Desktop.

```powershell
npm run test:game
```

Runs game/date/geometry/session tests without Docker.

Admin authentication, catalog, media, and challenge publication integration tests use a mock OIDC provider plus isolated DynamoDB Local and MinIO resources:

```powershell
docker compose up -d
npm run db:init
npm run test:admin
```

To run the DynamoDB Local integration test, start Compose and initialize the table first:

```powershell
docker compose up -d
npm run db:init
npm run test:db
```

`npm test` runs the game, admin/media/challenge, and DynamoDB test groups and therefore requires DynamoDB Local and MinIO. Admin integration tests use isolated DynamoDB tables and a temporary MinIO bucket for CRUD/media, public thumbnail retrieval, persistence after an application-server restart, and challenge draft/publish coverage; they do not restart MinIO or use the normal media bucket. Database integration tests create uniquely named temporary tables:

```powershell
npm test
```

The production infrastructure owner must provision a separate `daily-challenges` DynamoDB table with String partition key `id`, on-demand billing, and no TTL or secondary index, then grant the Nitro Lambda `dynamodb:GetItem`, `dynamodb:PutItem`, and `dynamodb:Scan` on that table. Publication also requires `dynamodb:TransactWriteItems` scoped to both the challenge and church tables; the transaction condition-checks all selected churches before publishing. Set the server-only `NUXT_DYNAMODB_CHALLENGES_TABLE` runtime value if the table is not named `daily-challenges`. No Terraform, IAM, or live AWS changes are included here. Until that table is provisioned, production gameplay cannot read its challenge repository; do not treat a missing table as an ordinary missing-date fallback.

For the complete browser journey, install Playwright's Chromium once and run:

```powershell
npx playwright install chromium
npm run test:e2e
```

The end-to-end tests require DynamoDB Local and MinIO and start a Nuxt server on `127.0.0.1:4179`. They seed uniquely named temporary tables and delete only those tables afterward; the normal church catalog and media are untouched. The admin integration uses a mock OIDC provider, temporary tables and bucket, and a generated camera image larger than 3 MiB. It publishes through the protected API, archives a selected church, and uses a separate anonymous browser to play all five frozen rounds, refresh, and share. The gameplay test blocks external map-tile requests, exercises map and coordinate guesses, checks refresh restoration and five reveals, validates the final score, and replays using the development reset. Abrupt termination may leave temporary resources for manual cleanup. CI installs Chromium and its Linux dependencies and runs these tests in the validation job. Playwright traces are retained on failure and uploaded as a short-lived CI artifact.

Lint, TypeScript, and application build:

```powershell
npm run lint
npm run typecheck
npm run build
```

Other existing scripts:

- `npm run preview` previews a previously generated Nuxt build.
- `npm run generate` runs Nuxt static generation with the configured default output.
- `npm run build:lambda` creates the Nitro `aws-lambda` output under `.output/lambda/`.
- `npm run generate:static` creates static output under `.output/static/`.

Infrastructure validation uses the same commands as CI and does not configure a live backend:

```powershell
terraform fmt -check -recursive infra
terraform -chdir=infra init -backend=false -input=false
terraform -chdir=infra validate
```

The checked-in `infra/.terraform.lock.hcl` pins provider selections for local validation and CI. Update it deliberately when changing providers.

The isolated cartography workflow has focused offline tests for archive validation, local byte-range retrieval, manifest preparation/rollback, and deployment boundaries:

```powershell
node --test tests/cartography.test.mjs tests/map-publishing.test.mjs
```

The manual workflow itself is documented in [Cartography](CARTOGRAPHY.md). Generation-only dispatches do not receive AWS credentials; production publishing and rollback require an authorized, reviewer-protected GitHub environment.

To publish an existing validated archive from Windows without regenerating it, use `tools/cartography/publish-existing.ps1`; it defaults to local validation-only and requires `-Publish`, a named AWS CLI profile with scoped permissions, and separate typed confirmations before upload and active-pointer activation. See the exact commands and minimum policy in [Cartography](CARTOGRAPHY.md). Do not run this against production without explicit operational authorization.

The CI workflow runs these application checks, DynamoDB Local integration, deployment builds, and Terraform validation. The production workflow has explicit stable release version selection and separate AWS authorization and deployment steps. See [Deployment](DEPLOYMENT.md) for the first authorized bootstrap and release procedure; do not invoke it or apply infrastructure without explicit approval.

## Troubleshooting

- **Gameplay map unavailable:** run the documented local PMTiles byte-range server and verify `NUXT_PUBLIC_CARTOGRAPHY_ARCHIVE_URL` in `.env`; production uses `/maps/manifests/active.json`. The game displays a retry message and retains coordinate entry when map data is unavailable.
- **Map labels unavailable:** set `NUXT_PUBLIC_CARTOGRAPHY_GLYPHS_URL` to an approved self-hosted Noto Serif glyph range endpoint. Geographic map layers and church-emphasis hints work without glyph labels.
- **DynamoDB Local connection refused:** ensure Docker is running and `docker compose up -d` completed; check `docker compose ps`.
- **Local church image is still the placeholder:** confirm MinIO is running, the browser base URL in `.env` points to the local bucket, the church has an uploaded primary photo, and the bucket contains the processed WebP objects. Check `docker compose logs minio-ready minio-bucket-init minio-public-read-init` for initialization errors.
- **Database initialization hangs:** check `docker compose logs dynamodb-local` for SQLite errors. If the data directory is not writable, restart with `docker compose up -d` so the volume initialization service can fix its ownership; do not remove the volume to troubleshoot.
- **Missing table:** verify `.env` has `NUXT_DYNAMODB_USE_LOCAL=true` and `NUXT_DYNAMODB_ENDPOINT=http://localhost:8000`, then run `npm run db:init`.
- **No churches available:** run `npm run db:seed` after initializing the local tables.
- **Port already allocated:** stop or reconfigure the conflicting service before starting Compose; do not remove its data.
- **Integration test cannot run without local mode:** `test:db` intentionally fails unless the local-mode flag and endpoint are configured. Do not point it at production.
- **Terraform version mismatch:** use Terraform 1.17.x, as required by the infrastructure version constraint.
- **Terraform initialization asks for a backend:** use the documented `-backend=false` validation command. Production deployment requires a separately bootstrapped state bucket and authorized workflow inputs; follow the documented, explicitly authorized local bootstrap procedure in [Deployment](DEPLOYMENT.md).

