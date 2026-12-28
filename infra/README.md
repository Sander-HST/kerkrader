# Infrastructure

Terraform in this directory defines the intended AWS deployment for Kerkrader.nl. These files describe the configured architecture; they do not establish that it has been provisioned or deployed.

## Architecture

CloudFront serves the static Nuxt output, private church media, and public-geography map archives from separate private S3 buckets using OAC, and forwards `/api/*` requests to an API Gateway HTTP API. `/maps/tiles/*` and `/maps/manifests/*` have immutable caching; `/maps/active.json` has a short cache. The frontend deployment workflow can write/delete objects only in the site bucket; a separate OIDC map publisher can write versioned map objects and the active pointer but cannot delete objects. API Gateway invokes a Nitro Lambda with media writes limited to the media bucket's `media/churches/*` prefix. A separately permissioned scheduled cleanup Lambda retries durable DynamoDB media cleanup records and can delete only that same object prefix. Route 53 provides DNS, and an ACM certificate in `us-east-1` provides TLS for CloudFront.

| Files | Responsibility |
| --- | --- |
| [cloudfront.tf](cloudfront.tf), [s3.tf](s3.tf) | Static, media, and map origins; CDN routing/cache policies; private bucket access |
| [api-gateway.tf](api-gateway.tf), [lambda.tf](lambda.tf) | HTTP API, Nitro and cleanup functions, schedule, and invocation |
| [dynamodb.tf](dynamodb.tf) | On-demand churches, game sessions, research integration, and media cleanup tables |
| [route53.tf](route53.tf), [acm.tf](acm.tf) | DNS and certificate validation |
| [iam.tf](iam.tf) | Lambda permissions, separate infrastructure-deploy and map-publisher OIDC roles |
| [monitoring.tf](monitoring.tf), [budgets.tf](budgets.tf) | Monitoring and cost alerts |
| [backend.tf](backend.tf), [versions.tf](versions.tf) | Remote state backend and Terraform/provider constraints |
| [variables.tf](variables.tf), [outputs.tf](outputs.tf) | Deployment inputs and useful resource outputs |

## Validation and deployment

The [development guide](../docs/DEVELOPMENT.md) documents safe formatting and backend-free validation. The [deployment workflow](../.github/workflows/deploy.yml) builds Lambda and static artifacts, verifies an exact release branch/tag pair, runs validation, creates a Terraform plan, then applies the saved plan and publishes the frontend in a separate job using AWS OIDC. See the [production setup and release guide](../docs/DEPLOYMENT.md).

Production deployment requires a separately bootstrapped S3 state bucket and configured GitHub/AWS resources. Budget alerts are notifications, not a spending cap. Never apply, destroy, or deploy live infrastructure without explicit authorization.

The Terraform-managed `research-integrations` table stores only token digests, rate-limit counters, expiring idempotency responses, and time-limited audit records. The Lambda policy grants only the required operations on that table and transactional writes to it plus the church table. `NUXT_RESEARCH_TOKEN_PEPPER` is intentionally not set by Terraform; production must inject a protected random secret without storing its value in Terraform state. The checked-in configuration does not establish that production resources have been applied or that the research API is live.

Church media writes remain separate from frontend publishing. The Nitro execution role can put/delete objects only under the media bucket's `media/churches/*` prefix. The cleanup worker has a separate role with delete-only access to that prefix and scans the church catalog before deleting. Deferred and referenced cleanup records are retained for operator review and surfaced by a CloudWatch alarm. The dedicated cleanup table is not TTL-expired; unresolved operations therefore remain inspectable. Checked-in Terraform is configuration only and does not prove that these permissions or resources have been applied.

Map archive publication is separate from application deployment and uses the manual [map publishing workflow](../.github/workflows/publish-maps.yml). Its generation-only job has no AWS permissions; publishing requires the protected `map-publishing` environment and a dedicated OIDC role. The map bucket has no public S3 access, is read through CloudFront OAC, and is not a target of the frontend `aws s3 sync --delete`. See [Cartography](../docs/CARTOGRAPHY.md) for generation, publication, cost, retention, and rollback operations.

See the [root README](../README.md), [Architecture](../docs/ARCHITECTURE.md), and [infrastructure agent guidance](AGENTS.md) for more context.
