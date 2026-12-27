# Infrastructure

Terraform in this directory defines the intended AWS deployment for Kerkrader.nl. These files describe the configured architecture; they do not establish that it has been provisioned or deployed.

## Architecture

CloudFront serves the static Nuxt output and private church media from separate S3 buckets using OAC, and forwards `/api/*` requests to an API Gateway HTTP API. The media bucket is reached through `/media/*` and is not writable by the frontend deployment workflow. API Gateway invokes a single Nitro Lambda, which can access on-demand DynamoDB churches and game-sessions tables (with TTL for sessions). Route 53 provides DNS, and an ACM certificate in `us-east-1` provides TLS for CloudFront.

| Files | Responsibility |
| --- | --- |
| [cloudfront.tf](cloudfront.tf), [s3.tf](s3.tf) | Static and media origins, CDN routing, and private bucket access |
| [api-gateway.tf](api-gateway.tf), [lambda.tf](lambda.tf) | HTTP API, Nitro function, and invocation |
| [dynamodb.tf](dynamodb.tf) | On-demand churches and game session tables |
| [route53.tf](route53.tf), [acm.tf](acm.tf) | DNS and certificate validation |
| [iam.tf](iam.tf) | Lambda permissions and GitHub Actions OIDC deployment role |
| [monitoring.tf](monitoring.tf), [budgets.tf](budgets.tf) | Monitoring and cost alerts |
| [backend.tf](backend.tf), [versions.tf](versions.tf) | Remote state backend and Terraform/provider constraints |
| [variables.tf](variables.tf), [outputs.tf](outputs.tf) | Deployment inputs and useful resource outputs |

## Validation and deployment

The [development guide](../docs/DEVELOPMENT.md) documents safe formatting and backend-free validation. The [deployment workflow](../.github/workflows/deploy.yml) builds Lambda and static artifacts, verifies an exact release branch/tag pair, runs validation, creates a Terraform plan, then applies the saved plan and publishes the frontend in a separate job using AWS OIDC. See the [production setup and release guide](../docs/DEPLOYMENT.md).

Production deployment requires a separately bootstrapped S3 state bucket and configured GitHub/AWS resources. Budget alerts are notifications, not a spending cap. Never apply, destroy, or deploy live infrastructure without explicit authorization.

Church media uploads are separate from frontend publishing. The Terraform-managed GitHub deployment role manages media-bucket configuration but is not granted S3 object write/delete actions; the Lambda role has no S3 permissions. Production upload instructions and the separately authorized uploader boundary are in the [development guide](../docs/DEVELOPMENT.md).

See the [root README](../README.md), [Architecture](../docs/ARCHITECTURE.md), and [infrastructure agent guidance](AGENTS.md) for more context.
