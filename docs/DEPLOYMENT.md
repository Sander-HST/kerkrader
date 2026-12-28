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

**Release blocker:** the packaged Nitro Lambda adapter currently decodes HTTP API v2 binary bodies as UTF-8 and its mock request stream does not support the upload handler's async iterator. An authenticated synthetic upload fails; do not deploy this integration for admin photo uploads until the adapter and bounded upload path are fixed and the packaged-artifact regression passes. Local Sharp and payload-size checks alone do not verify upload integrity.

Before deploying an admin-enabled release:

1. Review the merged A1–A5 contracts, the map origin/publisher changes, and this infrastructure change together. Preserve existing tables, session TTL, private buckets, and published challenge history.
2. Create a separate Google OAuth **Web application** for production with the exact authorized redirect URI `https://kerkrader.nl/api/auth/callback` (or `https://<configured-domain>/api/auth/callback`). Only `openid`, `email`, and `profile` scopes are used. Keep the local client and its localhost callback separate.
3. An authorized operator creates the environment-specific Secrets Manager secret referenced by Terraform and populates its SecretString as JSON, through a protected console workflow, with keys `NUXT_APP_SECRET`, `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`, and `NUXT_ADMIN_EMAILS`. Use a stable private 32-random-byte secret encoded as 64 hex characters; use exact comma-separated administrator emails, not wildcards. Do not put secret values in Terraform variables, state, plans, build environment, CLI arguments, logs, artifacts, or source. Terraform reads only secret metadata; use the AWS-managed Secrets Manager key unless separately reviewed key access is configured.
4. Separately approve and perform the existing MFA operator IAM bootstrap for the deployment role, Lambda execution role and its permissions boundary, including the exact challenge-table control-plane and secret-metadata permissions needed for refresh/create. Follow the targeted, separately reviewed procedure in [Infrastructure](../infra/README.md#validation-and-deployment). This must precede the release plan: the deployment role cannot grant its own new permissions or update the execution-role policy and boundary. Review all role-policy changes separately; do not broaden its trust or allow direct table-item or media-object writes. Because release authority includes updating Lambda code, it can indirectly use that function's permissions; protected releases and human review remain essential and are not replaced by direct IAM denies.
5. Review a private, non-destructive infrastructure plan. Ensure the challenge table, Lambda runtime permissions and configuration are ready before the A3/A4 app version becomes active; preserve the saved-plan/build-bundle matching and production environment approvals. Only then perform the authorized tagged release procedure below. A rollback must retain the challenge table and snapshots and use a newly reviewed release; do not destroy or replace existing resources.

Secret values are fetched on admin requests only and cached for up to five minutes per execution environment. Rotate them in the protected secret store, not through Terraform. Changes to the allowlist and Google credentials propagate after cache refresh; rotating the session secret invalidates existing admin sessions and in-flight logins. A failed refresh fails closed for admin access; public gameplay must remain available. No live setup or rotation is performed by this repository change.

On-demand challenge reads/writes, Secrets Manager storage/API calls, optional point-in-time recovery, and increased Lambda memory/duration add recurring cost. Check current regional pricing and the existing account budget alerts; alerts are not spending limits.

## Release a version

1. Merge reviewed features to `main`; it runs validation but never deploys.
2. Create a version line (for example `git switch -c release/1.0` from the reviewed main commit), push it and wait for CI. Hotfixes go through a PR to the release branch, then back to main.
3. On the tested release commit, create and push an annotated immutable tag, e.g. `git tag -a v1.0.0 -m "Kerkrader v1.0.0"` and `git push origin v1.0.0`. Optionally publish a GitHub Release from that tag for release notes. Do not move/reuse a tag.
4. Actions → Deploy production → Run workflow. Select **release/1.0** in the branch selector and enter **v1.0.0**. The preflight requires a stable SemVer tag matching the selected branch and exact dispatch commit, then full validation runs again without AWS access. The workflow never triggers from push, tag creation, or release publication. A mismatched or missing tag and `main` are rejected before AWS authorization.
5. Approve the production jobs deliberately. The plan job builds the exact commit, generates the plan, and stores the plan, Lambda ZIP and frontend together in the private state bucket. Review the plan before allowing apply. The apply job uses that matching bundle, uploads static output, invalidates CloudFront and checks the database health endpoint. Check the actual website and play through all five rounds; a healthy database endpoint alone does not establish working gameplay.
6. With at least five reviewed, eligible churches and finalized licensed images, smoke-check anonymous daily play and direct admin navigation, sign-in/sign-out, denial of a non-allowlisted identity, photo upload/thumbnail, draft/edit/publish and a publish conflict using explicitly authorized test content. Never expose an answer or credentials in logs. Absence of curated content is different from an inaccessible table. If a deployment fails after the apply, inspect state and start a fresh reviewed run; do not reuse a stale plan. For rollback, make a new patch release on the release branch containing the reviewed reversal; don't force-move existing release tags.

## Production data (separate operator action)

The local fixture scripts deliberately reject non-loopback endpoints. Do not repoint them at AWS. Use a separately authorized operator to import at least five reviewed, eligible church records into the output `churches_table_name` using DynamoDB's API/CLI (e.g. conditional PutItem for new items). Non-local publication requires finalized, attributed photos. Never store credentials, the actual daily answer catalog, or player records in Git. The deploy role has no direct church/challenge item or media object writes; the Lambda role performs the scoped catalog, challenge, session and processed-media operations. Production content, media rights and map provider terms must be reviewed before launch.

## Independent Netherlands map publication

The nationwide OSM map has a separate manual workflow, private S3 bucket, and OIDC publisher role. The normal frontend deployment still synchronizes only to `site_bucket_name`; its `--delete` operation cannot target map archives or church media. Configure the `map-publishing` GitHub environment with required reviewers and protected-branch restrictions, and set `AWS_MAP_PUBLISH_ROLE_ARN`, `MAP_BUCKET_NAME`, and `MAP_PUBLIC_BASE_URL` as environment variables. Terraform outputs the map bucket and publisher role names after an authorized infrastructure apply. Do not copy AWS access keys into GitHub.

Run **Generate and publish Netherlands map** from a protected branch with `publish=false` for validation only. To publish, explicitly set `publish=true` and approve the protected environment. A separate `rollback_version` dispatch restores a retained, compatible archive after the same approval, full archive validation, and CDN range check. See [Cartography](CARTOGRAPHY.md) for exact workflow inputs, manifest schemas, operational costs, retention, attribution, and smoke-check expectations. Production has not been published or smoke-tested by this repository change.

## Verification

Run the repository validation workflow and use `terraform fmt -check -recursive infra`, `terraform -chdir=infra init -backend=false -input=false`, and `terraform -chdir=infra validate` for offline/backend-free configuration checks. The release guard is independently testable with `bash tests/verify-release.test.sh`. Live AWS permissions, DNS, provisioning and gameplay still need verification.
