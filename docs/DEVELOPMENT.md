# Development

## Prerequisites

- Node.js 22.22.3+ within Node 22, 24.15.0+ within Node 24, or Node 26+, and npm (as required by the installed Nuxt version).
- Docker with the Compose plugin for DynamoDB Local and its integration test.
- Terraform 1.17.x only when validating infrastructure locally; CI uses 1.17.3.

## Install and configure

From the repository root:

```powershell
npm ci
Copy-Item .env.example .env
```

`.env.example` configures DynamoDB Local at `http://localhost:8000`, selects local mode, and names the table `churches`. It contains no credentials for AWS. Keep real secrets and local `.env` files untracked. The optional `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` values configure map tiles at build time; keep their provider and attribution consistent.

The same file configures the local `church-media` bucket and browser base URL (`http://localhost:9000/church-media`) and includes development-only MinIO root credentials. These credentials are for local MinIO only; do not reuse them in AWS or expose them through public runtime configuration. No AWS account is needed for local storage.

## Start the local database and app

```powershell
docker compose up -d
npm run db:init
npm run dev
```

Open `http://localhost:3000`. MinIO serves its S3-compatible API at `http://localhost:9000` and its management console at `http://localhost:9001`. Initialization services wait for MinIO, create the `church-media` bucket if needed, and enable local anonymous downloads; repeating bucket and policy commands is safe. The game falls back to the placeholder until a matching media object has been uploaded.

To display a developer-provided sample in the game:

1. Open `http://localhost:9001` and sign in with `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD` from `.env`.
2. Open the automatically-created `church-media` bucket. Create the object prefix `media/churches/<opaque-uuid>/` using a random UUID that does not encode a church name, location, or answer. To display the sample in the mock game, use a UUID already referenced by a mock prompt.
3. Upload separate WebP files as `original.webp` and `thumbnail.webp`. Do not add answer-identifying object metadata.
4. Reload `http://localhost:3000/raad` to see the uploaded thumbnail for its mock prompt.

The shared key convention is `media/churches/{opaque-id}/original.webp` and `media/churches/{opaque-id}/thumbnail.webp`. For CLI uploads, use an installed MinIO `mc` client pointed at `http://localhost:9000`, authenticate with the local root credentials, and copy to `church-media/<object-key>`.

To verify persistence, upload an object, run `docker compose restart minio`, then check the object in the console and reload the app. `docker compose down` retains named volumes; do not add `-v` if you want to keep local media. The mock gameplay does not require either database service, but the database integration test requires DynamoDB Local.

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

Runs game/date/geometry/session tests without Docker. To run the DynamoDB Local integration test, start Compose and initialize the table first:

```powershell
docker compose up -d
npm run db:init
npm run test:db
```

`npm test` runs both groups and therefore requires the local table:

```powershell
npm test
```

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

The CI workflow runs these application checks, DynamoDB Local integration, deployment builds, and Terraform validation. The production workflow has separate AWS authorization and deployment steps; do not invoke it or apply infrastructure without explicit approval.

## Troubleshooting

- **DynamoDB Local connection refused:** ensure Docker is running and `docker compose up -d` completed; check `docker compose ps`.
- **Local church image is still the placeholder:** confirm MinIO is running, the browser base URL in `.env` points to the local bucket, the prompt uses the exact opaque object key, and the bucket contains the WebP object. Check `docker compose logs minio-ready minio-bucket-init minio-public-read-init` for initialization errors.
- **Database initialization hangs:** check `docker compose logs dynamodb-local` for SQLite errors. If the data directory is not writable, restart with `docker compose up -d` so the volume initialization service can fix its ownership; do not remove the volume to troubleshoot.
- **Missing table:** verify `.env` has `NUXT_DYNAMODB_USE_LOCAL=true` and `NUXT_DYNAMODB_ENDPOINT=http://localhost:8000`, then run `npm run db:init`.
- **Integration test cannot run without local mode:** `test:db` intentionally fails unless the local-mode flag and endpoint are configured. Do not point it at production.
- **Map is blank or imagery terms differ:** check the build-time tile URL and matching attribution. The default Esri imagery endpoint may be subject to provider terms, attribution, rate limits, and availability.
- **Terraform version mismatch:** use Terraform 1.17.x, as required by the infrastructure version constraint.
- **Terraform initialization asks for a backend:** use the documented `-backend=false` validation command. Production deployment requires a separately bootstrapped state bucket and authorized workflow inputs; do not work around missing production configuration by applying locally.

