# Infrastructure

Terraform in this directory defines the intended AWS deployment for Kerkrader.nl. These files describe the configured architecture; they do not establish that it has been provisioned or deployed.

## Architecture

CloudFront serves the static Nuxt output, private church media, and public-geography map archives from separate private S3 buckets using OAC, and forwards `/api/*` requests to an API Gateway HTTP API. `/maps/tiles/*` and `/maps/manifests/*` have immutable caching; `/maps/active.json` has a short cache. The frontend deployment workflow can write/delete objects only in the site bucket; a separate OIDC map publisher can write versioned map objects and the active pointer but cannot delete objects. API Gateway invokes a Nitro Lambda with access to churches, game sessions, daily challenges, research integration records, and media cleanup intents. Nitro media writes remain limited to `media/churches/*`; a separately permissioned scheduled cleanup Lambda retries durable cleanup records and can delete only that same object prefix. Route 53 provides DNS, and an ACM certificate in `us-east-1` provides TLS for CloudFront.

| Files | Responsibility |
| --- | --- |
| [cloudfront.tf](cloudfront.tf), [s3.tf](s3.tf) | Static, media, and map origins; CDN routing/cache policies; private bucket access |
| [api-gateway.tf](api-gateway.tf), [lambda.tf](lambda.tf) | HTTP API, Nitro function, and invocation |
| [api-gateway.tf](api-gateway.tf), [lambda.tf](lambda.tf) | HTTP API, Nitro and cleanup functions, schedule, and invocation |
| [dynamodb.tf](dynamodb.tf) | On-demand churches, game sessions, daily challenges, research integration, and media cleanup tables |
| [route53.tf](route53.tf), [acm.tf](acm.tf) | DNS and certificate validation |
| [iam.tf](iam.tf) | Lambda permissions, separate infrastructure-deploy and map-publisher OIDC roles |
| [monitoring.tf](monitoring.tf), [budgets.tf](budgets.tf) | Monitoring and cost alerts |
| [backend.tf](backend.tf), [versions.tf](versions.tf) | Remote state backend and Terraform/provider constraints |
| [variables.tf](variables.tf), [outputs.tf](outputs.tf) | Deployment inputs and useful resource outputs |

## Validation and deployment

The [development guide](../docs/DEVELOPMENT.md) documents safe formatting and backend-free validation. The [deployment workflow](../.github/workflows/deploy.yml) builds Lambda and static artifacts, verifies an exact release branch/tag pair, runs validation, creates a Terraform plan, then applies the saved plan and publishes the frontend in a separate job using AWS OIDC. See the [production setup and release guide](../docs/DEPLOYMENT.md).

Production deployment requires a separately bootstrapped S3 state bucket and configured GitHub/AWS resources. Budget alerts are notifications, not a spending cap. Never apply, destroy, or deploy live infrastructure without explicit authorization.

The Nitro Lambda writes processed church media only below `media/churches/*` and can delete those generated keys to roll back partial uploads or failed metadata commits. It has no list, read, or bucket-configuration access. The media bucket remains private and CloudFront OAC is the read path; the GitHub deployment role can manage bucket configuration but cannot write or delete media objects. `NUXT_PUBLIC_MEDIA_BASE_URL=/` keeps media keys root-relative so `/media/churches/...` is served through the configured CloudFront media behavior rather than requiring a separately configured host.

The private `daily-challenges` table stores draft and published challenge records without TTL. Point-in-time recovery (PITR) is disabled by default; set `dynamodb_challenges_point_in_time_recovery_enabled = true` to opt in to continuous recovery (with the additional AWS backup storage cost). Table deletion protection guards against deleting the table but does not restore overwritten or deleted challenge items. With PITR disabled, challenge history has no Terraform-managed point-in-time recovery; accidental item changes or deletion require an external backup/restore source or are unrecoverable. The Terraform AWS provider v6.75.0 applies PITR setting changes via DynamoDB `UpdateContinuousBackups`; the deployment policy grants that action only on the challenge-table ARN. The Lambda role has only the repository operations it uses on that table (read, scan, conditional put, and transaction condition checks). Publishing also condition-checks church catalog items, so the role has the matching `dynamodb:ConditionCheckItem` action on the churches table. These challenge permissions extend the earlier church/session-only policy to support the merged A4/A5 challenge workflows.

Admin authentication uses the **pre-created** Secrets Manager secret named by `admin_secret_name` (default `kerkrader/production/admin-session`); Terraform does not create, read, or manage its value. Its `SecretString` must be a JSON object containing `NUXT_APP_SECRET` (at least 32 characters), `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`, and `NUXT_ADMIN_EMAILS` (an empty string disables all admin access). Terraform reads metadata only to set `NUXT_ADMIN_SECRET_ID` to the exact secret ARN. Lambda has `secretsmanager:GetSecretValue` only on that ARN; neither secret values nor admin allowlists are Terraform inputs, environment values, plans, or state. `NUXT_APP_URL` is set separately to the configured site origin. The application caches the secret for five minutes and does not use expired cache after a refresh failure; rotating the session secret invalidates existing sessions.

The API Gateway integration timeout is 29 seconds. Lambda defaults to a matching 29-second timeout and 512 MB to accommodate the bounded in-memory image upload processing; both remain configurable. The CloudFront API behavior stays uncached and forwards cookies, query strings, `Origin`, `X-CSRF-Token`, and `X-Photo-Metadata`. Request bodies and upload metadata are not logged.

The Lambda execution role has a Terraform-managed permissions boundary equal to its least-privilege runtime policy and the boundary cannot be destroyed by Terraform. Its policy uses calculated exact ARNs from the configured region, account, and resource names; boundary setup does not require the challenge table to exist first. The GitHub OIDC deployment role can read (but cannot create, delete, or change) the Lambda execution role, its policy, or the boundary; it also cannot mutate its own IAM role or policy. IAM trust/policy/boundary changes therefore require a human-bootstrap identity with IAM authority.

The deployment policy is split into customer-managed policies grouped by statement SID plus a narrowly scoped managed-policy read policy. The original policy document remains the baseline, but the old inline resource is removed from configuration. Its absence is **not** permission to delete it first: an ordinary full plan can propose that unsafe deletion before the replacement policies are attached. Follow the [staged operator migration](../docs/DEPLOYMENT.md#deployment-role-managed-policy-migration-operator-only), including inventory, quota checks, attach-only plan, verification and simulation before a separately reviewed removal. The original baseline has no explicit denies: self-mutation and direct data access are implicitly denied by the absence of grants, not by an explicit guard.

For Stage 1 only, after the runbook's inventory and comparison gates, an authorized operator creates and reviews an attach-only saved plan:

```sh
terraform -chdir=infra plan -input=false \
  -target=aws_iam_role_policy_attachment.github_deploy \
  -target=aws_iam_role_policy_attachment.github_deploy_policy_read \
  -out=iam-attach.tfplan
terraform -chdir=infra show -no-color iam-attach.tfplan
```

Do **not** run the following Stage 2 command together with Stage 1. Only after Stage 1's separately approved apply, inventory, equivalence checks and simulations succeed, confirm the old AWS policy corresponds to the orphan in state and prepare a fresh removal plan:

```sh
terraform -chdir=infra plan -input=false \
  -target=aws_iam_role_policy.github_deploy \
  -out=iam-remove-inline.tfplan
terraform -chdir=infra show -no-color iam-remove-inline.tfplan
```

Apply either saved plan only after all corresponding runbook gates and explicit approval. Stage 1 must contain only intended managed-policy and attachment creations; Stage 2 must contain only the old inline-policy deletion. Stop on any unexpected change or mismatch.

Other IAM bootstrap work, including the Lambda boundary, cleanup role and map-publisher role, is a **separate** human-approved operation, not part of either migration stage. Once the pre-created secret exists, an authorized operator can prepare and review a plan against the existing locked remote state:

```sh
terraform -chdir=infra plan -input=false \
  -target=aws_iam_policy.lambda_runtime_boundary \
  -target=aws_iam_role.lambda \
  -target=aws_iam_role_policy.lambda_runtime \
  -target=aws_iam_role.media_cleanup_lambda \
  -target=aws_iam_role_policy.media_cleanup_lambda_runtime \
  -target=aws_iam_role.github_map_publisher \
  -target=aws_iam_role_policy.github_map_publisher \
  -out=iam-other-bootstrap.tfplan
terraform -chdir=infra show -no-color iam-other-bootstrap.tfplan
```

Policy references can pull non-IAM dependencies into targeted plans. Stop on any unreviewed changes; never assume a targeted plan is IAM-only. Apply only after explicit approval and never use the GitHub OIDC role for IAM maintenance. Never reuse stale plans or disable state locking.

The policy tests include an offline AWS-provider rendering of the baseline and managed policies, including quota checks. After backend-free initialization, run:

```sh
terraform -chdir=infra init -backend=false -input=false
node --test tests/infra-deploy-policy-render.test.mjs
```

These checks do not simulate effective permissions against the target AWS account, organization SCPs, or resource policies. Before production bootstrap, an AWS operator separately authorized to use IAM policy simulation must verify the resulting deployment and Lambda role permissions in that account. No IAM simulation or live AWS operation is performed by local Terraform validation.

Lambda code/configuration deployment remains available to the protected GitHub deployment role and passes only the named Lambda execution role. This is a trusted code-publishing capability: deployed code runs with the runtime permissions, including reading the configured admin secret. The permissions boundary prevents role-policy escalation but cannot prevent authorized (or compromised) code deployment from using the Lambda's intended permissions; do not treat lack of direct Secrets Manager access on the GitHub role as eliminating that indirect trust.

The Terraform-managed `research-integrations` table stores only token digests, rate-limit counters, expiring idempotency responses, and time-limited audit records. The Lambda policy grants only repository-required item actions on the research, church, and media-cleanup tables; DynamoDB authorizes transactions through constituent item actions, not a `TransactWriteItems` IAM action. `NUXT_RESEARCH_TOKEN_PEPPER` is intentionally not set by Terraform; production must inject a protected random secret without storing its value in Terraform state. The checked-in configuration does not establish that production resources have been applied or that the research API is live.

Church media writes remain separate from frontend publishing. Nitro can put/delete objects only under the media bucket's `media/churches/*` prefix. The cleanup worker has a separate role with delete-only access to that prefix and scans the church catalog before deleting. Deferred and referenced cleanup records are retained for operator review and surfaced by a CloudWatch alarm. The dedicated cleanup table is not TTL-expired; unresolved operations therefore remain inspectable. The GitHub deployment role cannot write or delete media objects. Checked-in Terraform is configuration only and does not prove that these permissions or resources have been applied.

Map archive publication is separate from application deployment and uses the manual [map publishing workflow](../.github/workflows/publish-maps.yml). Its generation-only job has no AWS permissions; publishing requires the protected `map-publishing` environment and a dedicated OIDC role. The map bucket has no public S3 access, is read through CloudFront OAC, and is not a target of the frontend `aws s3 sync --delete`. See [Cartography](../docs/CARTOGRAPHY.md) for generation, publication, cost, retention, and rollback operations.

See the [root README](../README.md), [Architecture](../docs/ARCHITECTURE.md), and [infrastructure agent guidance](AGENTS.md) for more context.
