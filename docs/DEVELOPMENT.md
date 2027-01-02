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

Production uses a pre-created Secrets Manager secret referenced by `NUXT_ADMIN_SECRET_ID`; its JSON holds `NUXT_APP_SECRET`, both Google client variables, and `NUXT_ADMIN_EMAILS`. Lambda loads it only for admin authentication and caches it for at most five minutes. `NUXT_APP_URL` is the canonical HTTPS origin. Do not put secret values in Terraform inputs or deployment builds. The uncached `/api/*` route must forward cookies, query strings, `Origin`, `X-CSRF-Token`, and `X-Photo-Metadata`. Admin static shells contain no private data. See [Deployment](DEPLOYMENT.md) for operator bootstrap, rotation, and unverified production prerequisites.

## Research integration service tokens

The research integration requires the local `research-integrations` table and an explicit token pepper. Create a private random pepper in the untracked `.env` file:

```powershell
openssl rand -hex 32
```

Set the output as `NUXT_RESEARCH_TOKEN_PEPPER` in `.env`; do not commit, print in CI logs, or reuse a production value locally. `npm run db:init` creates the research table and enables TTL on `expiresAt`. Without a valid pepper, both token issuance and the service API fail closed.

An authenticated human admin can issue, list and revoke tokens at `/admin/integraties`. The page uses `POST /api/admin/integrations/research/tokens` with the admin cookie, exact `Origin`, and `X-CSRF-Token`. The JSON body has `name` (maximum 80 characters), `scopes` (a non-empty subset of the five documented scopes), and `expiresInDays` (1–90). The response contains a randomly generated token once; never put it in a URL, source file, issue comment, shell history, or log. `GET /api/admin/integrations/research/tokens` lists non-secret metadata. Revoke with `DELETE /api/admin/integrations/research/tokens/{token-id}` using the same human-admin protections. To rotate, issue and verify a replacement, update the local client secret, then revoke the old token. Revocation is checked against DynamoDB on each request. Losing a token means revoking it and issuing a new one; it cannot be recovered. For Windows setup, see [Local MCP setup](MCP_LOCAL_POC.md).

The service uses bearer-token authentication and HTTPS in production; HTTP is allowed only for loopback development. It has no cookie authentication, OAuth fallback, direct AWS credentials, or arbitrary admin forwarding. Reads cover draft, available, archived and legacy records; catalog mutations are draft-only. The `churches:read` scope searches with `GET /api/integrations/research/churches?search=…&limit=…&cursor=…` and reads one record at `/churches/{id}`. `churches:create-draft` creates at `POST /churches` using the ordinary draft fields and a body `idempotencyKey`. `churches:update-draft` uses `PATCH /churches/{id}` to update allowlisted draft fields and requires `version` plus `idempotencyKey`. `research:write` uses `PUT /churches/{id}/research` to attach validated research metadata, also requiring both. The separate `media:import` scope uses `POST /churches/{id}/photos` with the draft `version`, `idempotencyKey`, Commons file page/image URLs, author, credit, license ID/URL, and accessible description. Only Commons-confirmed CC0 1.0, CC BY 4.0, and CC BY-SA 4.0 evidence is accepted. The API fetches only pinned, public-IPv4 Commons HTTPS hosts, rejects redirects, and caps each response to 3 MiB. Imported photos require human approval before publication. JSON writes are capped at 32 KiB (the import body at 16 KiB); clients should send `Content-Length` so oversized bodies can be rejected before reading. Do not send idempotency keys in headers or query strings.

Create/update responses contain a restricted draft projection and duplicate flags, not media storage metadata. Exact matching OSM, Wikidata, or Rijksmonument identifiers are rejected; name and nearby matches are warnings for human review. At most 500 records are scanned for a duplicate check; an incomplete scan returns an error instead of silently accepting the write. Search scans at most 50 records per request and returns an opaque cursor; continue until `nextCursor` is null. A matching idempotency retry returns its saved result for 24 hours, while the same key with a different normalized payload returns `409`. Per token, distributed DynamoDB fixed-window limits are 60 reads and 10 writes per minute. Successful operations and bounded failure samples are audited without bodies or credentials. Unauthenticated failures are capped at 20 audit writes per Lambda process per minute; authenticated `429` failures are recorded once per service and action per process per minute, with a maximum of 300 distinct service/action pairs. If that capacity is exceeded, a single sanitized capacity warning is logged for that process and minute; further distinct pairs are not audited in that window.

### Production provisioning status

Terraform describes the on-demand `research-integrations` and `media-cleanups` tables. Research records use TTL and point-in-time recovery; cleanup intents have no TTL so pending operations remain inspectable. The Nitro role receives only repository-required actions on exact table ARNs, including `PutItem` on churches, conditional checks and item writes on research records, and `PutItem`/`DeleteItem` on cleanup records. DynamoDB transactions are authorized through constituent item actions, not a `dynamodb:TransactWriteItems` IAM action. The `media:import` scope uses the same narrowly scoped `PutObject`/`DeleteObject` access to generated `media/churches/*` keys as admin uploads. The role has no `DeleteItem` access to churches or research records, bucket-wide S3 access, or challenge-table permissions for the research API. A separate scheduled cleanup Lambda has its own role for cleanup-table scan/claim/delete, church-table scan, and S3 `DeleteObject` on that prefix. The five-minute schedule and deferred/blocked cleanup metrics are configured, but Terraform does not prove that resources or permissions exist in AWS; no live infrastructure was changed.

Research requests on the Lambda/API Gateway topology require an HTTPS `NUXT_APP_URL`, the Lambda deployment readiness variable `NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS=aws-api-gateway`, and a valid Nitro Lambda execution context. Terraform defaults `research_trusted_lambda_ingress_enabled` to `false`; leave it disabled until the deployed full Lambda policy, effective IAM permissions, and alternate invocation paths have been independently verified and a maintainer approves activation. The context check is additional consistency validation, not proof of API Gateway provenance; the whole-function Lambda policy is the invocation boundary. The approved HTTP API endpoint itself supports HTTPS and can be called directly; CloudFront also enforces HTTPS on `/api/*` and disables caching. Non-Lambda production continues to require an actually TLS-encrypted request socket, and loopback-only HTTP remains available for local development. Forwarded protocol headers are not trusted. See [Deployment](DEPLOYMENT.md#research-integration-production-readiness-and-windows-smoke-test-operator-only) for the policy migration and activation runbook. The Nitro Lambda also needs outbound DNS and HTTPS access to the allowlisted Wikimedia hosts; if deployed in a VPC, egress routing/NAT must be explicitly configured. The cleanup alarm has no notification action configured, so operations must monitor it or separately connect an approved notification target.

Before any token lookup, each execution environment admits at most 300 syntactically valid bearer-token attempts per minute, including legitimate tokens; exhaustion returns `429`. This is a per-process safety cap, not a distributed limiter, and may deny legitimate traffic under attack. Keep the checked-in API Gateway per-route throttling and Lambda reserved concurrency configured to bound aggregate unauthenticated requests across environments; enforce equivalent ingress limits in any other deployment. Production authentication cannot work if the table, IAM statements, trusted HTTPS ingress readiness, or pepper is missing. Verify the deployed policy and runtime configuration independently before issuing production tokens.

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

Research service tokens may receive a separate `media:import` scope. The import operation accepts only Wikimedia Commons HTTPS file/image hosts and verifies the exact page, image, author, and CC0 1.0, CC BY 4.0, or CC BY-SA 4.0 license through Commons metadata before downloading. DNS/IP validation pins each request to a public IPv4 address, redirects are rejected, and both metadata/image downloads are bounded. Imported photos require an administrator to inspect the source and license links in the church editor and explicitly approve them before the photo can be used for publication.

Each import writes a pending cleanup record to `media-cleanups` before uploading either object. A successful DynamoDB transaction attaches the photo and consumes the pending record atomically; failed or interrupted imports remain retryable. The scheduled Lambda claims work with a lease, checks church media references, and retries S3 deletes idempotently. Records with references are blocked and retained instead of deleted. Deferred and blocked work appears in CloudWatch logs and the `media-cleanup-unresolved` alarm. The cleanup table intentionally has no TTL; inspect it with cleanup logs when investigating unresolved records. The scheduled worker scans cleanup/catalog tables, so monitor scan cost and revisit the design before the catalogs become large.

To verify persistence, upload a photo through the admin UI, restart MinIO with `docker compose restart minio`, then reload the admin page and game. `docker compose down` retains named volumes; do not add `-v` if you want to keep local data. Gameplay and admin integration tests require DynamoDB Local and MinIO.

`npm run db:init` creates the `daily-challenges` table idempotently; it does not erase existing drafts or publications. The table uses a string `id` partition key, with no TTL or secondary index. Local seed data has no scheduled challenge by default, so the first daily request generates and persists a challenge. If an unpublished draft exists for that day, it is retained separately and is not published automatically.

In **Uitdagingen**, generate one date or a range of at most 90 days. Existing drafts and published dates are skipped; review and edit generated drafts before selecting them and confirming bulk publication. A date remains locked once published. The calendar API reports the publication source for downstream admin status; an absent calendar entry represents a missing date.

The initializer and seed script require explicit local mode and a loopback HTTP endpoint. The npm commands supply these from the local example configuration by default; direct script invocation must provide them explicitly. The seed upserts five stable IDs and does not delete other records. The initializer also creates the `game-sessions` table and enables TTL. Sessions expire after two days or at the next Amsterdam day; the HttpOnly cookie contains the bearer credential. In development, the `NUXT_PUBLIC_DEV_GAME_RESET_ENABLED` feature flag enables **Opnieuw beginnen (ontwikkeling)** on the landing and results pages. The local example sets it to `true`; set it to `false` in `.env` and restart the development server to disable the control and endpoint. Reset clears the browser's session cookie and draft. The endpoint also requires development mode and a loopback DynamoDB Local endpoint; it does not delete church records, media, or the abandoned session, which expires via TTL. Old browser-only mock progress is discarded rather than imported as authoritative state.

Compose runs a short root-owned initialization service to make the named data directory writable by DynamoDB Local's unprivileged user. It does not remove existing data. MinIO data is stored in its own named volume.

The local MinIO services use a digest-pinned public Chainguard image containing both `minio` and `mc`. The MinIO server runs as root in its container so it can use existing volumes created by the previous image; this is only for local development.

## Production media management prerequisites

The admin API performs a bounded upload through the existing API Gateway and Nitro Lambda; it does not use presigned URLs, a staging bucket, browser-to-S3 CORS, or a separately credentialed uploader. Production photos must continue to be stored in the private media bucket and read through CloudFront `/media/*` with OAC. The frontend deployment identity must not write or delete media.

Before relying on production catalog/media operations, the infrastructure owner must verify the Terraform plan has been reviewed and the configured resources and permissions have been applied through the authorized deployment process. The checked-in roles are scoped as follows:

1. The Nitro role has only `s3:PutObject`/`s3:DeleteObject` for `arn:aws:s3:::<media-bucket>/media/churches/*`; it has no read, list, ACL, bucket-management, or staging-bucket permission.
2. The scheduled cleanup Lambda has a distinct role with `s3:DeleteObject` on that same prefix only, plus cleanup-table claim/list/delete and church-table scan permissions.
3. Keep the private media bucket, public-access block, CloudFront OAC read path, and `NUXT_MEDIA_BUCKET`. Production must leave `NUXT_MEDIA_USE_LOCAL` false and must not set an S3 endpoint or static access keys; the AWS SDK uses the Lambda execution role.
4. The Terraform-managed `media-cleanups` table has no TTL. The five-minute EventBridge schedule, cleanup Lambda, and CloudWatch alarm must be provisioned and monitored.
5. Keep API caching disabled and ensure access/application logs do not record request bodies, authorization values, source contents, or image bytes.

The handler limits raw uploads to 3 MiB, keeping their base64-encoded API Gateway/Lambda invocation payload below the synchronous Lambda request limit. Native image processing uses Sharp 0.35.6, whose Node engine requirement is `>=20.9.0`; its Linux x64 build is included by the existing `aws-lambda` deployment target. `npm run build:lambda` also bundles the scheduled cleanup entrypoint in the same deployment archive. The repository currently targets `nodejs22.x` and the default Lambda x86_64 architecture. Terraform changes are configuration only; no apply, deployment, or live AWS change was performed for this task.

## Tests and checks

The local research MCP plugin and its stdio protocol test are documented in
[Local MCP setup](MCP_LOCAL_POC.md). Run its focused test with
`npm run test:mcp`; the test does not connect to ChatGPT Desktop.

```powershell
npm run test:game
```

Runs game/date/geometry/session tests without Docker.

Admin authentication, catalog, media, challenge publication, and research integration tests use a mock OIDC provider plus isolated DynamoDB Local and MinIO resources:

```powershell
docker compose up -d
npm run db:init
npm run test:admin
```

The admin integration suite verifies service-token issuance, scopes, expiry/revocation, draft-only writes and status races, mass-assignment rejection, idempotent retry behavior, distributed throttling, and redacted audit records. Focused media-import/cleanup tests also run within `npm run test:admin` and can be run directly with `node --experimental-strip-types --test tests/media-cleanup.test.mjs tests/research-media-import.test.mjs`.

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

Terraform configures the `daily-challenges` DynamoDB table with String partition key `id`, on-demand billing, and no TTL or secondary index. The scoped Lambda policy allows `GetItem`, `PutItem`, `Scan`, and `ConditionCheckItem` on that table, plus `ConditionCheckItem` on churches for atomic publication. AWS authorizes constituent operations rather than a `dynamodb:TransactWriteItems` IAM action; see [AWS transaction IAM guidance](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html). Until the table is provisioned in production, gameplay cannot read its challenge repository; do not treat a missing table as an ordinary missing-date fallback.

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

### Validation and release evidence

`Validate` reports the existing `app` and `terraform` checks for pull requests,
testing GitHub's merge candidate rather than just the PR head. Pushes to `main`
and stable `release/MAJOR.MINOR` branches validate the pushed commit fully;
feature and patch staging branch pushes do not start a separate validation.
Create a protected release branch from a commit with the required successful
checks. A PR merge candidate and a later protected-branch commit can differ and
are intentionally validated separately. Superseded standalone runs for the same
PR or push ref are cancelled; production calls are isolated.
All PRs currently run the full suite, including documentation-only changes:
the narrow documentation allowlist and complete merge-diff handling have not
been established safely. Terraform-only changes also retain app checks because
application and deployment tests consume infrastructure configuration.

After release branch, tag and SHA verification, a deployment may reuse only
recent full-coverage evidence from a trusted same-repository push to `main` or
the selected stable release branch at that exact SHA. Missing, stale, ambiguous
or unsuccessful evidence falls back to fresh full validation. The explicit
deployment gate blocks other outcomes. Deployment builds are still made on the
selected release commit in the plan job and paired with its private saved plan;
no executable build artifact is promoted from a previous run.

`npm test` covers cartography, game, admin and database suites. Full validation
also runs the standalone MCP and map-publishing tests, release/checkout and
infrastructure boundary checks, browser tests, and deployment artifact tests.

The default Nuxt, static and Lambda builds exercise distinct presets and are
retained, including the static secret-leak and Lambda archive checks. Builds use
the pinned Node/npm toolchain; extracted Lambda artifacts are separately tested
on Node 22, matching the configured Lambda runtime. Chromium installation in the
baseline PR run took 20 seconds and offline Terraform initialization 8 seconds.
No browser or provider cache was added without measured net savings; npm's
download cache remains enabled and `npm ci` remains mandatory.

The three historical validation runs linked from #81 consumed approximately
16m 18s of combined job time, not wall-clock time or Copilot AI usage. The
patch-staging push in that event pattern no longer triggers standalone
validation; PR and protected-branch checks remain. Hosted post-change runner
time and cache hit rates are not yet measured.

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

