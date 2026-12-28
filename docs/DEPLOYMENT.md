# Production setup and releases

The following procedure is for an authorized human operator. No resources are provisioned by this guide alone. The target region is Ireland (`eu-west-1`); CloudFront's ACM certificate is managed in `us-east-1`. No permanent AWS access key is required.

## One-time prerequisites

1. Use a non-root AWS admin identity with MFA and authenticate on your workstation (`aws login --profile kerkrader --region eu-west-1`). Check the account and identity before running any AWS commands.
2. Create the private, versioned, encrypted S3 state bucket `kerkrader-terraform-state-<account-id>`, with all public access blocked. The application buckets are created by Terraform, not by hand. Keep the state key stable: `kerkrader/production/terraform.tfstate`. S3 native locking uses the corresponding `.tflock` object.
3. Create the IAM OIDC provider `https://token.actions.githubusercontent.com` with audience `sts.amazonaws.com`. Terraform reads this external provider.
4. Create exactly one public Route 53 hosted zone for `kerkrader.nl`. If moving from a DNSSEC-signed zone, disable DNSSEC with the registrar, confirm the parent DS record has disappeared, copy any existing necessary records, and change all nameservers to the four assigned by Route 53. Wait for delegation before applying: ACM validates through public DNS.
5. On the existing state bucket, configure a lifecycle rule limited to the prefix `kerkrader/production/deployments/`: expire current and noncurrent bundle versions after 7 days and abort incomplete multipart uploads after 1 day. Do **not** apply this rule to the state or lock prefix. Saved plans contain potentially sensitive values and must never be published as GitHub artifacts.

## Protect GitHub before granting AWS access

In **Settings → Environments**, create `production` and restrict deployment branches to **selected branches only**, pattern `release/*` (branch, not tag). Add yourself or a trusted maintainer as a required reviewer; for a single maintainer allow self-review. Disable administrator bypass when supported. Protect `main` and `release/*` with PRs and the validation checks; restrict creation/update/deletion of `v*` tags to trusted maintainers. Do not grant the role to pull requests, forks, or arbitrary refs. The environment branch restriction matters because GitHub's environment-based OIDC subject does not include the branch.

The repository was created in December 2026; the default immutable OIDC subject is `repo:Sander-HST@244898903/kerkrader@1486887807:environment:production`. Terraform matches only this exact subject and the STS audience. If the OIDC subject template is deliberately customized, verify the issued claim and set the `AWS_GITHUB_OIDC_SUBJECT` environment variable and update `github_oidc_subject` through the admin bootstrap process; never relax it to an organization-wide wildcard.

Set environment variables (not secrets):

| Name | Value |
| --- | --- |
| AWS_REGION | eu-west-1 |
| TF_STATE_BUCKET | Actual private state bucket name |
| AWS_GITHUB_OIDC_PROVIDER_ARN | Actual ARN from IAM |
| AWS_DEPLOY_ROLE_ARN | Terraform output `github_deployment_role_arn` after the initial apply |

Set environment **secret** `BUDGET_ALERT_EMAIL` to your own notification email. The budget variable is required and sensitive. The $10/month default budget currently covers the account, not just resources tagged Kerkrader. Confirm alert delivery; it is not a spending limit.

## Local first plan (no provisioning)

The deployment role is managed by this application's Terraform configuration and does not exist until the first apply. Use the MFA-backed admin CLI profile only for the first authorized provisioning and subsequent IAM-policy maintenance. Do not manually create a duplicate deployment role or attach AdministratorAccess to GitHub. From the repository root in PowerShell, after reviewing/merging the release changes and checking out the intended release version:

```powershell
$env:AWS_PROFILE = "kerkrader"
$accountId = aws sts get-caller-identity --query Account --output text
aws sts get-caller-identity
$stateBucket = "kerkrader-terraform-state-$accountId"
$env:TF_VAR_terraform_state_bucket = $stateBucket
$env:TF_VAR_github_oidc_provider_arn = "arn:aws:iam::${accountId}:oidc-provider/token.actions.githubusercontent.com"
$env:TF_VAR_budget_alert_email = Read-Host "Budget notification email"
npm ci
npm run build:lambda
terraform -chdir=infra init -input=false "-backend-config=bucket=$stateBucket" "-backend-config=key=kerkrader/production/terraform.tfstate" "-backend-config=region=eu-west-1" "-backend-config=encrypt=true" "-backend-config=use_lockfile=true"
terraform -chdir=infra plan -input=false -out=first.tfplan
```

If Terraform cannot use the AWS CLI login profile directly, create a separate shared-config profile using `aws configure set credential_process "aws configure export-credentials --profile kerkrader" --profile kerkrader-terraform` and select that profile with `$env:AWS_PROFILE = "kerkrader-terraform"`. Do not export credentials into a file or paste them into GitHub.

Review the plan; live provisioning requires explicit approval, successful domain delegation, and a release commit ready for deployment. Only then run `terraform -chdir=infra apply first.tfplan` (re-plan if stale). This first apply provisions infrastructure and the Lambda but does not publish the static frontend; the first release workflow will publish it. Keep the plan private and remove it once no longer needed. Retrieve the deploy role ARN with `terraform -chdir=infra output -raw github_deployment_role_arn` and put it in the production environment variable. The deployment role cannot update its own trust or inline policy by design; later IAM-policy changes require a separately approved admin Terraform operation, rather than self-escalation. Review the initial apply and subsequent plans for permissions required by provider operations.

## Admin integration bootstrap (operator only)

Before deploying an admin-enabled release:

1. Review the merged A1–A5 contracts, the map origin/publisher changes, and this infrastructure change together. Preserve existing tables, session TTL, private buckets, and published challenge history.
2. Create a separate Google OAuth **Web application** for production with the exact authorized redirect URI `https://kerkrader.nl/api/auth/callback` (or `https://<configured-domain>/api/auth/callback`). Only `openid`, `email`, and `profile` scopes are used. Keep the local client and its localhost callback separate.
3. An authorized operator creates the environment-specific Secrets Manager secret referenced by Terraform and populates its SecretString as JSON, through a protected console workflow, with keys `NUXT_APP_SECRET`, `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`, and `NUXT_ADMIN_EMAILS`. Use a stable private 32-random-byte secret encoded as 64 hex characters; use exact comma-separated administrator emails, not wildcards. Do not put secret values in Terraform variables, state, plans, build environment, CLI arguments, logs, artifacts, or source. Terraform reads only secret metadata; use the AWS-managed Secrets Manager key unless separately reviewed key access is configured.
4. Separately approve and perform the existing MFA operator IAM bootstrap for the deployment role, Lambda execution role and its permissions boundary, including the exact challenge-table control-plane and secret-metadata permissions needed for refresh/create. Follow the targeted, separately reviewed procedure in [Infrastructure](../infra/README.md#validation-and-deployment). This must precede the release plan: the deployment role cannot grant its own new permissions or update the execution-role policy and boundary. Review all role-policy changes separately; do not broaden its trust or allow direct table-item or media-object writes. Because release authority includes updating Lambda code, it can indirectly use that function's permissions; protected releases and human review remain essential and are not replaced by direct IAM denies.
5. Review a private, non-destructive infrastructure plan. Ensure the challenge table, Lambda runtime permissions and configuration are ready before the A3/A4 app version becomes active; preserve the saved-plan/build-bundle matching and production environment approvals. Only then perform the authorized tagged release procedure below. A rollback must retain the challenge table and snapshots and use a newly reviewed release; do not destroy or replace existing resources.

Secret values are fetched on admin requests only and cached for up to five minutes per execution environment. Rotate them in the protected secret store, not through Terraform. Changes to the allowlist and Google credentials propagate after cache refresh; rotating the session secret invalidates existing admin sessions and in-flight logins. A failed refresh fails closed for admin access; public gameplay must remain available. No live setup or rotation is performed by this repository change.

On-demand challenge reads/writes, Secrets Manager storage/API calls, optional point-in-time recovery, and increased Lambda memory/duration add recurring cost. Check current regional pricing and the existing account budget alerts; alerts are not spending limits.

## v0.2 readiness (operator only)

The maintainer confirmed the first production deployment succeeded at `v0.1.4`; the production catalog is intentionally empty. The upgrade to v0.2 and its new features have not been verified in production.

| Release | Reconciliation |
| --- | --- |
| v0.1.1 | Route dependencies, supported CloudFront headers, and unreserved Nitro concurrency retained. |
| v0.1.2 | Event-commit checkout and SHA-256 regression checks retained. |
| v0.1.3 | Scoped provider reads and IAM action mappings combined with newer resource scopes. |
| v0.1.4 | Scoped Lambda code-signing configuration read retained. |

Before any authorized v0.2 release:

- Review the exact release and compare a fresh private admin plan with the existing state. Expected additions include challenge, research and cleanup tables, map bucket and CloudFront resources, cleanup worker and schedule, and new IAM roles/policies. Expect in-place Lambda, API, CloudFront and IAM configuration changes. Replacement or migration cannot be ruled out without the real plan; stop on unexpected deletion, replacement, state drift or missing resources. Preserve existing state, data and buckets.
- Configure the production environment variables and `BUDGET_ALERT_EMAIL` described above, and the pre-created `admin_secret_name` secret and Google OAuth client described in the admin bootstrap. Separately approve the required IAM bootstrap, including the cleanup and map-publisher roles, before relying on the deploy role. Resource-ID-scoped policy statements may pull dependent resources into a targeted plan; inspect it and do not assume an IAM-only plan.
- Both Nitro and the cleanup worker default to unreserved concurrency. The observed account quota of ten is not a permanent application ceiling or cost cap. Confirm quota and available capacity before configuring either reservation. The cleanup worker no longer has a function-specific concurrency ceiling by default; monitor overlapping runs, throttling and the cleanup alarm.
- Research remains fail-closed: the checked-in Lambda configuration does not securely supply `NUXT_RESEARCH_TOKEN_PEPPER` or enable `NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS`. Do not enable it until an independently reviewed protected runtime delivery mechanism and the ingress conditions in [Development](DEVELOPMENT.md#research-integration-service-tokens) are in place; rotating the pepper invalidates tokens. Never put the pepper in Terraform state, plans, artifacts or logs.
- After review and validation, create the release branch and immutable tag through the authorized process below, dispatch the protected workflow with that branch and tag, review its fresh plan and approve separately. Smoke-check public play, admin login/logout, upload and challenge publication only with authorized content; check map manifests and byte ranges if published, and research scopes only if securely enabled. An empty catalog is not proof that DynamoDB is inaccessible.

## Recover from a partial bootstrap apply

If an initial apply failed after creating some resources, continue from the existing remote state and the unchanged key `kerkrader/production/terraform.tfstate`; do not create another bucket or state key. The failed apply may have left resources partially configured or tainted, and Lambda presence in state does not establish that it is healthy. Before planning, initialize the existing backend as above, then inspect the state and the function:

```powershell
terraform -chdir=infra state list
terraform -chdir=infra state show aws_lambda_function.nitro
aws lambda get-function-configuration --function-name kerkrader-production-nitro --region eu-west-1 --query "{State:State,LastUpdateStatus:LastUpdateStatus,ReservedConcurrentExecutions:ReservedConcurrentExecutions,LastUpdateStatusReason:LastUpdateStatusReason}"
```

Build the hotfix artifact from the reviewed release commit (`npm ci`, then `npm run build:lambda`) and create a **fresh** plan against the existing remote state. Do not reuse the plan saved by the failed apply:

```powershell
terraform -chdir=infra plan -input=false -out=hotfix.tfplan
terraform -chdir=infra show hotfix.tfplan
```

Keep the plan private. Review every proposed replacement, taint recovery, and deletion, especially changes involving DynamoDB tables or other data-bearing resources. Apply the fresh plan only after maintainer approval. If AWS has a resource that is not represented in state, stop and document reconciliation for an authorized operator; do not delete it, create a duplicate, or edit/import state as part of this hotfix.

The default `lambda_reserved_concurrency = -1` removes the function-specific concurrency ceiling until a quota-compatible reservation is explicitly configured. The account was verified to permit 10 concurrent executions at the time of the bootstrap, but AWS may change account quotas. Existing API Gateway per-route throttling and budget alerts remain in place; neither is a hard spending cap.

## Recover the v0.1.2 deployment-role permission failure (v0.1.3)

This procedure is for the maintainer after reviewing and merging the IAM hotfix PR and creating the immutable `v0.1.3` tag. The coding agent does not create tags or make live AWS changes. Use the existing production state bucket and key; do not bootstrap a new state or reuse a previous plan.

Check out the exact reviewed release commit and confirm the MFA-backed admin CLI profile/account before running Terraform:

```powershell
git fetch origin --tags
git switch --detach v0.1.3
$tagCommit = (git rev-parse "v0.1.3^{commit}").Trim()
$headCommit = (git rev-parse HEAD).Trim()
if ($headCommit -ne $tagCommit) { throw "Checkout does not match v0.1.3" }

aws login --profile kerkrader --region eu-west-1
aws sts get-caller-identity --profile kerkrader
$env:AWS_PROFILE = "kerkrader"
```

Confirm the login was completed using the maintainer's MFA-backed admin identity and that the caller identity is the expected production account and authorized admin; do not continue on a mismatched account or identity. Rebuild the Lambda artifact from this exact tag, initialize against the existing remote state, and create a fresh plan:

```powershell
npm ci
npm run build:lambda
$accountId = (aws sts get-caller-identity --query Account --output text).Trim()
$stateBucket = "kerkrader-terraform-state-$accountId"
$env:TF_VAR_terraform_state_bucket = $stateBucket
$env:TF_VAR_github_oidc_provider_arn = "arn:aws:iam::${accountId}:oidc-provider/token.actions.githubusercontent.com"
$env:TF_VAR_budget_alert_email = Read-Host "Budget notification email"

terraform -chdir=infra init -input=false `
  "-backend-config=bucket=$stateBucket" `
  "-backend-config=key=kerkrader/production/terraform.tfstate" `
  "-backend-config=region=eu-west-1" `
  "-backend-config=encrypt=true" `
  "-backend-config=use_lockfile=true"
terraform -chdir=infra plan -input=false -out=iam-v013.tfplan
terraform -chdir=infra show -no-color iam-v013.tfplan
```

Keep the plan private. Review every proposed change against the existing state. Stop if there are unexpected deletions, replacements, or unrelated changes. A local `npm run build:lambda` can produce a different Lambda ZIP/source hash from the deployed artifact, so a Lambda code update may appear alongside the IAM policy update. Verify that difference against the exact tagged source and review it explicitly; do not describe the plan as necessarily IAM-only. After review, use the separately authorized admin profile to apply that fresh plan:

```powershell
terraform -chdir=infra apply -input=false iam-v013.tfplan
```

The GitHub deployment role cannot and must not update its own trust or inline policy. Only after the admin apply succeeds should the maintainer dispatch **Deploy production** with branch `release/0.1` and version `v0.1.3`. The workflow will create a fresh plan from the dispatch commit; review that plan and approve the guarded deployment deliberately. Never reuse either this local plan or a stale workflow plan.

### Follow-up: v0.1.3 Lambda refresh denial (v0.1.4)

The maintainer's v0.1.3 deployment reached Terraform refresh but was denied `lambda:GetFunctionCodeSigningConfig` on the Nitro function. The pinned AWS provider 6.75.0 reads the code-signing association even when none is configured ([function flatten/read implementation](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/lambda/function.go#L2220-L2250)). The hotfix grants only this read action on the existing Nitro function ARN; it does not allow modifying code signing or change the runtime role.

After reviewing/merging the hotfix and tagging `v0.1.4`, repeat the separate admin bootstrap procedure above using that exact tag, a fresh plan (e.g. `iam-v014.tfplan`), and the existing remote state. Review the policy/code changes and apply only after approval. Then dispatch **Deploy production** from `release/0.1` with version `v0.1.4`. No new resources are required by this fix. Live permission verification remains an operator step.

## Deployment-role IAM audit and evidence

The release configuration remains pinned to AWS provider `6.75.0` in `infra/.terraform.lock.hcl`. The additional provider-derived actions below are static findings from that pinned source and the AWS Service Authorization Reference, not live-tested permissions. In particular:

| Finding | IAM permission and scope | Evidence |
| --- | --- | --- |
| Confirmed in the v0.1.2 refresh failure | `budgets:ListTagsForResource` on the exact monthly budget ARN; `cloudfront:DescribeFunction` on the exact pretty-URLs function ARN; `route53:ListHostedZones` on `*`; `s3:GetAccelerateConfiguration` on the site and media bucket ARNs | Production access-denial evidence in issue #59; AWS [Budgets](https://docs.aws.amazon.com/service-authorization/latest/reference/list_budgets.html), [CloudFront](https://docs.aws.amazon.com/service-authorization/latest/reference/list_cloudfront.html), [Route 53](https://docs.aws.amazon.com/service-authorization/latest/reference/list_route53.html), and [S3](https://docs.aws.amazon.com/service-authorization/latest/reference/list_s3.html) references |
| Required by pinned S3 bucket refresh | `s3:GetReplicationConfiguration` and `s3:GetLifecycleConfiguration` on only the two application bucket ARNs (the site lifecycle read was already present) | Provider [`bucket.go` v6.75.0](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/s3/bucket.go#L1017-L1119) reads acceleration, lifecycle, and replication configuration even when those settings are absent |
| Required by pinned tag helpers | `cloudwatch:ListTagsForResource` on the exact Lambda alarm ARN and `cloudfront:ListTagsForResource` on this deployment's distribution, function, cache policies, origin access controls, and origin request policy | Provider [`metric_alarm.go`](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/cloudwatch/metric_alarm.go#L42-L47), [CloudWatch tag helper](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/cloudwatch/tags_gen.go#L26-L41), and [CloudFront tag helper](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/cloudfront/tags_gen.go#L26-L30) |
| Required by configured role and function refresh/update paths | `iam:ListRolePolicies`, `iam:ListAttachedRolePolicies`, and conditional `iam:ListRoleTags` on the two managed roles; `iam:ListInstanceProfilesForRole` on the Lambda execution role's delete path; `lambda:ListTags` and `lambda:ListVersionsByFunction` on the Nitro function; and `lambda:DeleteFunctionConcurrency` on that function when changing reserved concurrency to `-1` | Provider [`role.go`](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/iam/role.go#L321-L343), [tag interceptor](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/provider/sdkv2/tags_interceptor.go#L89-L98), [Lambda tag helper](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/lambda/tags_gen.go#L26-L41), and [Lambda function implementation](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/lambda/function.go#L1106-L1126); the `-1` setting is configured in `infra/variables.tf` |

AWS API names do not always match IAM action names. In the pinned Budgets provider, `DescribeBudget`, `DescribeNotificationsForBudget`, and `DescribeSubscribersForNotification` are authorized by `budgets:ViewBudget`; budget and notification/subscriber create, modify, and delete operations use `budgets:ModifyBudget`. Tag reads and updates use `budgets:ListTagsForResource`, `budgets:TagResource`, and `budgets:UntagResource`. The invalid policy entries `budgets:DescribeBudget` and `budgets:DeleteBudget` were removed. See provider [`budget.go`](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/budgets/budget.go#L507-L598) and the [Budgets authorization reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_budgets.html).

Similarly, S3 bucket-encryption, ownership-control, and public-access-block delete API calls authorize through `s3:PutEncryptionConfiguration`, `s3:PutBucketOwnershipControls`, and `s3:PutBucketPublicAccessBlock`; the invalid `s3:DeleteBucketEncryption`, `s3:DeleteBucketOwnershipControls`, and `s3:DeleteBucketPublicAccessBlock` entries were removed. The correct put permissions are already present. The S3 configuration-read statement contains only the site and media bucket ARNs, not object ARNs or the state bucket. Bucket creation is limited to the exact two application bucket names. CloudFront read/update/delete/tag actions are limited to ARNs derived from this Terraform configuration; the preexisting specific CloudFront creation actions remain in the discovery statement. The broad `cloudfront:List*`, `iam:List*`, and `lambda:List*` grants were replaced by the provider-required specific list actions and resource scopes. None of these changes grants the deployment role permission to write game items, media objects, or its own IAM policy/trust.

The static audit maps the remaining reviewed operations to existing policy statements: Route 53 record changes and change polling; API Gateway resource operations; DynamoDB table, TTL, backup-metadata and tag reads; ACM certificate reads/tags; Lambda code/configuration, tag reads and scoped execution-role operations; CloudWatch log-group/metric-alarm operations; S3 state, lock, private bundle and static-site operations; and CloudFront invalidation. This mapping is not live verification and remains subject to the unresolved API Gateway tag path above. `dynamodb:UpdateContinuousBackups` was not added because the release has no PITR configuration change. `cloudwatch:DescribeAlarms` is scoped to the metric alarm used here; this is not a composite alarm. The workflow's `aws s3 cp`, `sync --delete`, `rm`, and `cloudfront create-invalidation` operations remain limited to the existing state/bundle paths, site bucket, and site distribution.

**Unresolved authorization detail:** API Gateway v2 resource/stage tag helpers call GetTags, TagResource, and UntagResource, which map to `apigateway:GET`, `apigateway:POST`, and `apigateway:DELETE`. The v2 API path is `/v2/tags/{resource-arn}`, while AWS IAM tagging examples describe `/tags/*`; the current release policy's API Gateway resource path is `/apis*`. Static source/reference review did not establish the exact IAM resource ARN needed for that tag path. No speculative `/tags/*` permission was added. If an authorized provider refresh/update reports this denial, confirm the required path with targeted policy simulation and a fresh plan before making the narrowest justified follow-up.

After the separate admin policy apply, an operator can use IAM policy simulation to check representative allows and deny boundaries. For example, with the authorized CLI profile and exact bucket names:

```powershell
$deployRoleArn = terraform -chdir=infra output -raw github_deployment_role_arn
$accountId = (aws sts get-caller-identity --query Account --output text).Trim()
$siteBucket = "kerkrader-production-$accountId-site"
$mediaBucket = "kerkrader-production-$accountId-media"
$prettyUrlsFunctionArn = "arn:aws:cloudfront::${accountId}:function/kerkrader-production-pretty-urls"

aws iam simulate-principal-policy --policy-source-arn $deployRoleArn `
  --action-names s3:GetAccelerateConfiguration `
  --resource-arns "arn:aws:s3:::$siteBucket" "arn:aws:s3:::$mediaBucket"
aws iam simulate-principal-policy --policy-source-arn $deployRoleArn `
  --action-names cloudfront:DescribeFunction --resource-arns $prettyUrlsFunctionArn
aws iam simulate-principal-policy --policy-source-arn $deployRoleArn `
  --action-names iam:PutRolePolicy --resource-arns $deployRoleArn
aws iam simulate-principal-policy --policy-source-arn $deployRoleArn `
  --action-names s3:PutObject `
  --resource-arns "arn:aws:s3:::$mediaBucket/media/churches/example.webp" "arn:aws:s3:::unrelated-bucket/example.webp"
```

Expect the first two checks to be allowed and the latter two denied. This simulation is an operator check only: it was not run by the coding agent, may not model every policy/SCP/resource-policy condition, and does not replace a real provider refresh using the deployment role. A successful static test or simulation is not evidence that production deployment permissions have been validated.

## Release a version

1. Merge reviewed features to `main`; it runs validation but never deploys.
2. Create a version line (for example `git switch -c release/1.0` from the reviewed main commit), push it and wait for CI. Hotfixes go through a PR to the release branch, then back to main.
3. On the tested release commit, create and push an annotated immutable tag, e.g. `git tag -a v1.0.0 -m "Kerkrader v1.0.0"` and `git push origin v1.0.0`. Optionally publish a GitHub Release from that tag for release notes. Do not move/reuse a tag.
4. Actions → Deploy production → Run workflow. In the branch selector select the **branch**, not the tag (e.g. **release/1.0**), and enter its already-created tag in the **version** input (e.g. **v1.0.0**). For the `0.1.2` hotfix, after review, green CI, merge and creation of the immutable `v0.1.2` tag, select branch **release/0.1** and enter **v0.1.2** in version. The preflight requires a stable SemVer tag matching the selected branch and exact dispatch commit, then full validation runs again without AWS access. Validation, plan and apply verify their checked-out HEAD against the event commit; an advancing branch cannot silently replace the verified commit. The workflow never triggers from push, tag creation, or release publication. A mismatched or missing tag and `main` are rejected before AWS authorization.
5. Approve the production jobs deliberately. The plan job builds the exact commit, generates the plan, and stores the plan, Lambda ZIP and frontend together in the private state bucket. Review the plan before allowing apply. The apply job uses that matching bundle, uploads static output, invalidates CloudFront and checks the database health endpoint. Check the actual website and play through all five rounds; a healthy database endpoint alone does not establish working gameplay.
6. With at least five reviewed, eligible churches and finalized licensed images, smoke-check anonymous daily play and direct admin navigation, sign-in/sign-out, denial of a non-allowlisted identity, photo upload/thumbnail, draft/edit/publish and a publish conflict using explicitly authorized test content. Never expose an answer or credentials in logs. Absence of curated content is different from an inaccessible table. If a deployment fails after the apply, inspect state and start a fresh reviewed run; do not reuse a stale plan. For rollback, make a new patch release on the release branch containing the reviewed reversal; don't force-move existing release tags.

## Production data (separate operator action)

The local fixture scripts deliberately reject non-loopback endpoints. Do not repoint them at AWS. Use a separately authorized operator to import at least five reviewed, eligible church records into the output `churches_table_name` using DynamoDB's API/CLI (e.g. conditional PutItem for new items). Non-local publication requires finalized, attributed photos. Never store credentials, the actual daily answer catalog, or player records in Git. The deploy role has no direct church/challenge item or media object writes; the Lambda role performs the scoped catalog, challenge, session and processed-media operations. Production content, media rights and map provider terms must be reviewed before launch.

## Independent Netherlands map publication

The nationwide OSM map has a separate manual workflow, private S3 bucket, and OIDC publisher role. The normal frontend deployment still synchronizes only to `site_bucket_name`; its `--delete` operation cannot target map archives or church media. Configure the `map-publishing` GitHub environment with required reviewers and protected-branch restrictions, and set `AWS_MAP_PUBLISH_ROLE_ARN`, `MAP_BUCKET_NAME`, and `MAP_PUBLIC_BASE_URL` as environment variables. Terraform outputs the map bucket and publisher role names after an authorized infrastructure apply. Do not copy AWS access keys into GitHub.

Run **Generate and publish Netherlands map** from a protected branch with `publish=false` for validation only. To publish, explicitly set `publish=true` and approve the protected environment. A separate `rollback_version` dispatch restores a retained, compatible archive after the same approval, full archive validation, and CDN range check. See [Cartography](CARTOGRAPHY.md) for exact workflow inputs, manifest schemas, operational costs, retention, attribution, and smoke-check expectations. Production has not been published or smoke-tested by this repository change.

## Verification

Run the repository validation workflow and use `terraform fmt -check -recursive infra`, `terraform -chdir=infra init -backend=false -input=false`, and `terraform -chdir=infra validate` for offline/backend-free configuration checks. The release guard and checkout regression tests are independently testable with `bash tests/verify-release.test.sh` (requires Git with SHA-256 repository support and Ruby). Live AWS permissions, DNS, deployment and gameplay still need verification.
