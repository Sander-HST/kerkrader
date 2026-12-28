# Infrastructure

Terraform in this directory defines the intended AWS deployment for Kerkrader.nl. These files describe the configured architecture; they do not establish that it has been provisioned or deployed.

## Architecture

CloudFront serves the static Nuxt output, private church media, and public-geography map archives from separate private S3 buckets using OAC, and forwards `/api/*` requests to an API Gateway HTTP API. `/maps/tiles/*` and `/maps/manifests/*` have immutable caching; `/maps/active.json` has a short cache. The frontend deployment workflow can write/delete objects only in the site bucket; a separate OIDC map publisher can write versioned map objects and the active pointer but cannot delete objects. Church media remains unwritable by either publishing path. API Gateway invokes a single Nitro Lambda, which can access the churches and game-sessions tables plus the dedicated, encrypted research-integrations table. Route 53 provides DNS, and an ACM certificate in `us-east-1` provides TLS for CloudFront.

| Files | Responsibility |
| --- | --- |
| [cloudfront.tf](cloudfront.tf), [s3.tf](s3.tf) | Static, media, and map origins; CDN routing/cache policies; private bucket access |
| [api-gateway.tf](api-gateway.tf), [lambda.tf](lambda.tf) | HTTP API, Nitro function, and invocation |
| [dynamodb.tf](dynamodb.tf) | On-demand churches, game sessions, and research integration state |
| [route53.tf](route53.tf), [acm.tf](acm.tf) | DNS and certificate validation |
| [iam.tf](iam.tf) | Lambda permissions, separate infrastructure-deploy and map-publisher OIDC roles |
| [monitoring.tf](monitoring.tf), [budgets.tf](budgets.tf) | Monitoring and cost alerts |
| [backend.tf](backend.tf), [versions.tf](versions.tf) | Remote state backend and Terraform/provider constraints |
| [variables.tf](variables.tf), [outputs.tf](outputs.tf) | Deployment inputs and useful resource outputs |

## Validation and deployment

The [development guide](../docs/DEVELOPMENT.md) documents safe formatting and backend-free validation. The [deployment workflow](../.github/workflows/deploy.yml) builds Lambda and static artifacts, verifies an exact release branch/tag pair, runs validation, creates a Terraform plan, then applies the saved plan and publishes the frontend in a separate job using AWS OIDC. See the [production setup and release guide](../docs/DEPLOYMENT.md).

Production deployment requires a separately bootstrapped S3 state bucket and configured GitHub/AWS resources. Budget alerts are notifications, not a spending cap. Never apply, destroy, or deploy live infrastructure without explicit authorization.

The Terraform-managed `research-integrations` table stores only token digests, rate-limit counters, expiring idempotency responses, and time-limited audit records. The Lambda policy grants only the required operations on that table and transactional writes to it plus the church table. `NUXT_RESEARCH_TOKEN_PEPPER` is intentionally not set by Terraform; production must inject a protected random secret without storing its value in Terraform state. The checked-in configuration does not establish that production resources have been applied or that the research API is live.

Church media uploads are separate from frontend publishing. The Terraform-managed GitHub deployment role manages media-bucket configuration but is not granted S3 object write/delete actions; the Lambda role has no S3 permissions. Production upload instructions and the separately authorized uploader boundary are in the [development guide](../docs/DEVELOPMENT.md).

Map archive publication is separate from application deployment and uses the manual [map publishing workflow](../.github/workflows/publish-maps.yml). Its generation-only job has no AWS permissions; publishing requires the protected `map-publishing` environment and a dedicated OIDC role. The map bucket has no public S3 access, is read through CloudFront OAC, and is not a target of the frontend `aws s3 sync --delete`. See [Cartography](../docs/CARTOGRAPHY.md) for generation, publication, cost, retention, and rollback operations.

See the [root README](../README.md), [Architecture](../docs/ARCHITECTURE.md), and [infrastructure agent guidance](AGENTS.md) for more context.
