# Development

## Prerequisites

- Node.js 22.22.3+ within Node 22, 24.15.0+ within Node 24, or Node 26+, and npm (as required by the installed Nuxt version).
- Docker with the Compose plugin for DynamoDB Local and its integration test.
- Terraform 1.17.x only when validating infrastructure locally; CI uses 1.17.3.

## Install and configure

From the repository root:

```powershell
npm ci
```

The local `dev`, `db:init`, `db:seed`, and `test:db` commands explicitly load `.env.example` first and `.env` second, if present; process environment variables take precedence. Copy `.env.example` to `.env` only when overriding local defaults. The example selects local mode, points DynamoDB at `http://localhost:8000`, and names the table `churches`. It contains no credentials for AWS. Keep real secrets and local `.env` files untracked. The optional `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` values configure map tiles at build time; keep their provider and attribution consistent.

The same file configures the local `church-media` bucket and browser base URL (`http://localhost:9000/church-media`) and includes development-only MinIO root credentials. These credentials are for local MinIO only; do not reuse them in AWS or expose them through public runtime configuration. No AWS account is needed for local storage.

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

Production integration is not included in application code changes. The infrastructure owner must provide `NUXT_APP_SECRET`, `NUXT_APP_URL=https://kerkrader.nl`, both Google client variables, and `NUXT_ADMIN_EMAILS` to the Nitro Lambda at runtime using protected configuration. Keep `/api/*` routed to Lambda with caching disabled; forward cookies, query strings, and the `Origin` header. The current CloudFront configuration already has those forwarding and cache settings. Public static routing must continue serving `/admin` and `/admin/inloggen` as `index.html`; it must not invoke SSR or fetch private admin data. No Terraform or live AWS configuration is changed here.

## Start the local database and app

```powershell
docker compose up -d
npm run db:init
npm run db:seed
npm run dev
```

Open `http://localhost:3000`. MinIO serves its S3-compatible API at `http://localhost:9000` and its management console at `http://localhost:9001`. Initialization services wait for MinIO, create the `church-media` bucket if needed, and enable local anonymous downloads; repeating bucket and policy commands is safe. The game falls back to the placeholder until a matching media object has been uploaded.

To display a developer-provided sample in the game:

1. Open `http://localhost:9001` and sign in with `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD` from `.env`.
2. Open the automatically-created `church-media` bucket. Create the object prefix `media/churches/<opaque-uuid>/` using a random UUID that does not encode a church name, location, or answer. To display a sample, use the opaque UUID already referenced by a seeded prompt.
3. Upload separate WebP files as `original.webp` and `thumbnail.webp`. Do not add answer-identifying object metadata.
4. Reload `http://localhost:3000/raad` to see the uploaded thumbnail for its prompt.

The shared key convention is `media/churches/{opaque-id}/original.webp` and `media/churches/{opaque-id}/thumbnail.webp`. For CLI uploads, use an installed MinIO `mc` client pointed at `http://localhost:9000`, authenticate with the local root credentials, and copy to `church-media/<object-key>`.

To verify persistence, upload an object, run `docker compose restart minio`, then check the object in the console and reload the app. `docker compose down` retains named volumes; do not add `-v` if you want to keep local media. Gameplay requires DynamoDB Local.

The initializer and seed script require explicit local mode and a loopback HTTP endpoint. The npm commands supply these from the local example configuration by default; direct script invocation must provide them explicitly. The seed upserts five stable IDs and does not delete other records. The initializer also creates the `game-sessions` table and enables TTL. Sessions expire after two days or at the next Amsterdam day; the HttpOnly cookie contains the bearer credential. In development, the `NUXT_PUBLIC_DEV_GAME_RESET_ENABLED` feature flag enables **Opnieuw beginnen (ontwikkeling)** on the landing and results pages. The local example sets it to `true`; set it to `false` in `.env` and restart the development server to disable the control and endpoint. Reset clears the browser's session cookie and draft. The endpoint also requires development mode and a loopback DynamoDB Local endpoint; it does not delete church records, media, or the abandoned session, which expires via TTL. Old browser-only mock progress is discarded rather than imported as authoritative state.

Compose runs a short root-owned initialization service to make the named data directory writable by DynamoDB Local's unprivileged user. It does not remove existing data. MinIO data is stored in its own named volume.

The local MinIO services use a digest-pinned public Chainguard image containing both `minio` and `mc`. The MinIO server runs as root in its container so it can use existing volumes created by the previous image; this is only for local development.

## Production media upload

Production media is served from the private S3 media bucket through the site's CloudFront `/media/*` behavior. Use a separately authorized media-uploader identity with `s3:PutObject` scoped to `arn:aws:s3:::<media-bucket>/media/churches/*`; do not use the frontend deployment workflow or grant the Lambda role S3 access. The uploader role is intentionally not provisioned by this change.

After obtaining an opaque UUID and the media bucket name from the authorized infrastructure operator, set these PowerShell variables and upload each WebP object:

```powershell
$MediaBucket = "replace-with-media-bucket-name"
$OpaqueId = "replace-with-opaque-uuid"
aws s3 cp .\original.webp "s3://$MediaBucket/media/churches/$OpaqueId/original.webp" --content-type image/webp --cache-control "public, max-age=31536000, immutable"
aws s3 cp .\thumbnail.webp "s3://$MediaBucket/media/churches/$OpaqueId/thumbnail.webp" --content-type image/webp --cache-control "public, max-age=31536000, immutable"
```

The fixed object key is also the cache identity; publish changed media under a new opaque ID rather than overwriting a cached object. Keep church names, coordinates, and challenge answers out of keys and object metadata.

## Tests and checks

```powershell
npm run test:game
```

Runs game/date/geometry/session tests without Docker.

Admin authentication and authorization tests, including a local mock OIDC provider, run without Docker:

```powershell
npm run test:admin
```

To run the DynamoDB Local integration test, start Compose and initialize the table first:

```powershell
docker compose up -d
npm run db:init
npm run test:db
```

`npm test` runs the game, admin, and DynamoDB test groups and therefore requires DynamoDB Local. Database integration tests create and remove uniquely named test tables and run a temporary Nuxt server:

```powershell
npm test
```

For the complete browser journey, install Playwright's Chromium once and run:

```powershell
npx playwright install chromium
npm run test:e2e
```

The end-to-end test requires DynamoDB Local and starts its own Nuxt server on `127.0.0.1:4179`. It seeds uniquely named temporary tables and deletes only those tables afterward; the normal church catalog and media are untouched. It blocks external map-tile requests, exercises map and coordinate guesses, checks refresh restoration and five reveals, validates the final score, and replays using the development reset. CI installs Chromium and its Linux dependencies and runs this test in the validation job. Playwright traces are retained on failure and uploaded as a short-lived CI artifact.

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

The CI workflow runs these application checks, DynamoDB Local integration, deployment builds, and Terraform validation. The production workflow has explicit stable release version selection and separate AWS authorization and deployment steps. See [Deployment](DEPLOYMENT.md) for the first authorized bootstrap and release procedure; do not invoke it or apply infrastructure without explicit approval.

## Troubleshooting

- **DynamoDB Local connection refused:** ensure Docker is running and `docker compose up -d` completed; check `docker compose ps`.
- **Local church image is still the placeholder:** confirm MinIO is running, the browser base URL in `.env` points to the local bucket, the prompt uses the exact opaque object key, and the bucket contains the WebP object. Check `docker compose logs minio-ready minio-bucket-init minio-public-read-init` for initialization errors.
- **Database initialization hangs:** check `docker compose logs dynamodb-local` for SQLite errors. If the data directory is not writable, restart with `docker compose up -d` so the volume initialization service can fix its ownership; do not remove the volume to troubleshoot.
- **Missing table:** verify `.env` has `NUXT_DYNAMODB_USE_LOCAL=true` and `NUXT_DYNAMODB_ENDPOINT=http://localhost:8000`, then run `npm run db:init`.
- **No churches available:** run `npm run db:seed` after initializing the local tables.
- **Port already allocated:** stop or reconfigure the conflicting service before starting Compose; do not remove its data.
- **Integration test cannot run without local mode:** `test:db` intentionally fails unless the local-mode flag and endpoint are configured. Do not point it at production.
- **Map is blank or imagery terms differ:** check the build-time tile URL and matching attribution. The default Esri imagery endpoint may be subject to provider terms, attribution, rate limits, and availability.
- **Terraform version mismatch:** use Terraform 1.17.x, as required by the infrastructure version constraint.
- **Terraform initialization asks for a backend:** use the documented `-backend=false` validation command. Production deployment requires a separately bootstrapped state bucket and authorized workflow inputs; follow the documented, explicitly authorized local bootstrap procedure in [Deployment](DEPLOYMENT.md).

