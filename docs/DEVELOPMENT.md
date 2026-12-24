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

## Start the local database and app

```powershell
docker compose up -d
npm run db:init
npm run dev
```

Open `http://localhost:3000`. The mock gameplay does not require DynamoDB Local, but the database integration test does. Stop the service when finished with `docker compose down`; the named volume is retained.

Compose runs a short root-owned initialization service to make the named data directory writable by DynamoDB Local's unprivileged user. It does not remove existing data.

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
- **Database initialization hangs:** check `docker compose logs dynamodb-local` for SQLite errors. If the data directory is not writable, restart with `docker compose up -d` so the volume initialization service can fix its ownership; do not remove the volume to troubleshoot.
- **Missing table:** verify `.env` has `NUXT_DYNAMODB_USE_LOCAL=true` and `NUXT_DYNAMODB_ENDPOINT=http://localhost:8000`, then run `npm run db:init`.
- **Integration test cannot run without local mode:** `test:db` intentionally fails unless the local-mode flag and endpoint are configured. Do not point it at production.
- **Map is blank or imagery terms differ:** check the build-time tile URL and matching attribution. The default Esri imagery endpoint may be subject to provider terms, attribution, rate limits, and availability.
- **Terraform version mismatch:** use Terraform 1.17.x, as required by the infrastructure version constraint.
- **Terraform initialization asks for a backend:** use the documented `-backend=false` validation command. Production deployment requires a separately bootstrapped state bucket and authorized workflow inputs; do not work around missing production configuration by applying locally.

