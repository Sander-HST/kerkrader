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

## Release a version

1. Merge reviewed features to `main`; it runs validation but never deploys.
2. Create a version line (for example `git switch -c release/1.0` from the reviewed main commit), push it and wait for CI. Hotfixes go through a PR to the release branch, then back to main.
3. On the tested release commit, create and push an annotated immutable tag, e.g. `git tag -a v1.0.0 -m "Kerkrader v1.0.0"` and `git push origin v1.0.0`. Optionally publish a GitHub Release from that tag for release notes. Do not move/reuse a tag.
4. Actions → Deploy production → Run workflow. In the branch selector select the **branch**, not the tag (e.g. **release/1.0**), and enter its already-created tag in the **version** input (e.g. **v1.0.0**). For the `0.1.2` hotfix, after review, green CI, merge and creation of the immutable `v0.1.2` tag, select branch **release/0.1** and enter **v0.1.2** in version. The preflight requires a stable SemVer tag matching the selected branch and exact dispatch commit, then full validation runs again without AWS access. Validation, plan and apply verify their checked-out HEAD against the event commit; an advancing branch cannot silently replace the verified commit. The workflow never triggers from push, tag creation, or release publication. A mismatched or missing tag and `main` are rejected before AWS authorization.
5. Approve the production jobs deliberately. The plan job builds the exact commit, generates the plan, and stores the plan, Lambda ZIP and frontend together in the private state bucket. Review the plan before allowing apply. The apply job uses that matching bundle, uploads static output, invalidates CloudFront and checks the database health endpoint. Check the actual website and play through all five rounds; a healthy database endpoint alone does not establish working gameplay.
6. If a deployment fails after the apply, inspect state and start a fresh reviewed run; do not reuse a stale plan. For rollback, make a new patch release on the release branch containing the reviewed reversal; don't force-move existing release tags.

For this `0.1.1` hotfix, forward-port only the API Gateway route dependency, CloudFront header-policy correction, and Lambda concurrency default to `main` for `v0.2.0`. Review the current `main` and coordinate the overlapping CloudFront headers and Lambda configuration with I1 (#41); do not merge the whole release branch if it conflicts. Preserve the newer admin, map, and research requirements and any separate map-origin/publisher boundaries in the forward-port.

For `0.1.2`, separately forward-port the checkout and exact-event-commit checks, regression tests and dispatch clarification to `main`. At main commit `99fc7c231e278fc2d95163c911bc9930bd076321bf5aa6ca12ca267f7cef75d9`, `deploy.yml` has the same three explicit raw-SHA checkouts; `validate.yml` uses implicit checkout. `publish-maps.yml` uses implicit checkout rather than the same raw-SHA pattern; coordinate any independent SHA-256 or event-commit hardening with map publishing, rather than changing its publishing boundaries in this hotfix. Reconcile workflow and documentation changes with I1 (#41, PR #51) and map publishing; do not merge unrelated `main` changes into `release/0.1`.

## Production data (separate operator action)

The local fixture scripts deliberately reject non-loopback endpoints. Do not repoint them at AWS. Use a separately authorized operator to import at least five reviewed, enabled church records into the output `churches_table_name` using DynamoDB's API/CLI (e.g. conditional PutItem for new items). Never store credentials, the actual daily answer catalog, or player records in Git. For optional photographs, use the media upload process in [Development](DEVELOPMENT.md). The deploy role cannot write church data or media objects; the Lambda role reads the church catalog and writes only game-session records. Production content, media rights and map provider terms must be reviewed before launch.

## Verification

Run the repository validation workflow and use `terraform fmt -check -recursive infra`, `terraform -chdir=infra init -backend=false -input=false`, and `terraform -chdir=infra validate` for offline/backend-free configuration checks. The release guard and checkout regression tests are independently testable with `bash tests/verify-release.test.sh` (requires Git with SHA-256 repository support and Ruby). Live AWS permissions, DNS, deployment and gameplay still need verification.
