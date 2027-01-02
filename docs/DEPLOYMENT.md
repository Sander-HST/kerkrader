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
| RESEARCH_TRUSTED_LAMBDA_INGRESS_ENABLED | `false` or unset until the research ingress checks and explicit maintainer GO below; `true` only after approval |

Set environment **secret** `BUDGET_ALERT_EMAIL` to your own notification email. The budget variable is required and sensitive. The $10/month default budget currently covers the account, not just resources tagged Kerkrader. Confirm alert delivery; it is not a spending limit.

Do not define `RESEARCH_TRUSTED_LAMBDA_INGRESS_ENABLED` at repository or organization scope: GitHub's `vars` context can otherwise supply that value when the production environment variable is absent.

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

First inventory the account and state as described in the [managed-policy migration](#deployment-role-managed-policy-migration-operator-only). On a genuinely empty bootstrap, the deployment-role output and state addresses do not exist yet: use `terraform -chdir=infra state list` and `aws iam get-role --role-name kerkrader-production-github-deploy` (substitute the actual configured project/environment name) to check independently. Confirm `NoSuchEntity` rather than treating an authorization or network error as absence. Only a genuinely new bootstrap with no existing deployment role or legacy inline policy may use this initial full plan; an existing role requires the staged migration. Review the plan; live provisioning requires explicit approval, successful domain delegation, and a release commit ready for deployment. Confirm all five policy attachments are present. Only then run `terraform -chdir=infra apply first.tfplan` (re-plan if stale). This first apply provisions infrastructure and the Lambda but does not publish the static frontend; the first release workflow will publish it. Keep the plan private and remove it once no longer needed. Retrieve the deploy role ARN with `terraform -chdir=infra output -raw github_deployment_role_arn` and put it in the production environment variable. The deployment role cannot update its own trust or policies by design; later IAM-policy changes require a separately approved admin Terraform operation, rather than self-escalation. Review the initial apply and subsequent plans for permissions required by provider operations.

## Admin integration bootstrap (operator only)

Before deploying an admin-enabled release:

1. Review the merged A1–A5 contracts, the map origin/publisher changes, and this infrastructure change together. Preserve existing tables, session TTL, private buckets, and published challenge history.
2. Create a separate Google OAuth **Web application** for production with the exact authorized redirect URI `https://kerkrader.nl/api/auth/callback` (or `https://<configured-domain>/api/auth/callback`). Only `openid`, `email`, and `profile` scopes are used. Keep the local client and its localhost callback separate.
3. An authorized operator creates the environment-specific Secrets Manager secret referenced by Terraform and populates its SecretString as JSON, through a protected console workflow, with keys `NUXT_APP_SECRET`, `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`, and `NUXT_ADMIN_EMAILS`. Use a stable private 32-random-byte secret encoded as 64 hex characters; use exact comma-separated administrator emails, not wildcards. Do not put secret values in Terraform variables, state, plans, build environment, CLI arguments, logs, artifacts, or source. Terraform reads only secret metadata; use the AWS-managed Secrets Manager key unless separately reviewed key access is configured.
4. Separately approve and perform the existing MFA operator IAM bootstrap for the deployment role, Lambda execution role and its permissions boundary, including the exact challenge-table control-plane and secret-metadata permissions needed for refresh/create. Follow the [staged deployment-role procedure](#deployment-role-managed-policy-migration-operator-only) and separately review other IAM changes. This must precede the release plan: the deployment role cannot grant its own new permissions or update the execution-role policy and boundary. Review all role-policy changes separately; do not broaden its trust or allow direct table-item or media-object writes. Because release authority includes updating Lambda code, it can indirectly use that function's permissions; protected releases and human review remain essential and are not replaced by direct IAM denies.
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
- Research remains fail-closed. The coordinated implementation adds loading a stable pepper from a separately pre-created Secrets Manager secret and a transport-readiness gate for token issuance; this is not evidence that the change is merged or deployed. Trusted Lambda ingress is unsupported pending an independently reviewed provenance design. Do not issue production research tokens until that security gate is resolved. Pepper rotation invalidates tokens; never put the pepper in Terraform state, plans, artifacts, arguments or logs.
- After review and validation, create the release branch and immutable tag through the authorized process below, dispatch the protected workflow with that branch and tag, review its fresh plan and approve separately. Smoke-check public play, admin login/logout, upload and challenge publication only with authorized content; check map manifests and byte ranges if published, and research scopes only if securely enabled. An empty catalog is not proof that DynamoDB is inaccessible.

## Research integration production readiness and Windows smoke test (operator only)

**Pending production verification; production smoke testing is currently blocked.** This is an operator checklist, not evidence that production research integration is configured or available. The coordinated implementation adds loading a separately pre-created Secrets Manager secret named `kerkrader/production/research-token-pepper`, with JSON field `NUXT_RESEARCH_TOKEN_PEPPER` containing at least 32 characters of cryptographic randomness, a five-minute runtime cache and exact-secret-ARN IAM access. Review the change and exact secret metadata/runtime behavior; it does not establish that the secret exists or is deployed. Terraform declares the research table name and `NUXT_APP_URL`; neither these settings nor the implementation change prove the live runtime is configured.

Token-issuance preflight and token generation use the same transport/readiness gate as research requests before retrieving the pepper. The production gate requires an HTTPS `NUXT_APP_URL`, `NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS=aws-api-gateway`, and a matching Nitro Lambda execution context. Lambda context and request headers are not provenance proof; HTTPS is enforced by API Gateway and the deployment's full resource policy restricts invocations to the intended HTTP API. The approved API Gateway HTTPS endpoint may be accessed directly; CloudFront-only ingress is not required. Non-Lambda production still requires an actually TLS-encrypted socket. Terraform defaults `research_trusted_lambda_ingress_enabled` to `false`, and no production setting was enabled or applied for this change.

The Nitro function uses one `aws_lambda_resource_policy` on its unqualified ARN. It allows `apigateway.amazonaws.com` only for this account's API execution ARN, the `$default` stage, any HTTP method, and the `api/*` application route paths. Its explicit denies list both the unqualified function ARN and a qualified-ARN wildcard for requests from any other principal service or with missing/mismatched `aws:SourceArn`. Source tests assert the policy structure and exercise representative allow/deny cases, but do not prove effective live IAM evaluation or qualified-invocation coverage. There is no Lambda Function URL in checked-in Terraform. The policy resource has `prevent_destroy`; the deploy role receives only `GetResourcePolicy` and `PutResourcePolicy` on the Nitro function (the existing scoped Add/Remove permission actions remain for Lambda policy operations and the separate cleanup trigger). No `DeleteResourcePolicy`, `lambda:InvokeFunction`, IAM write, or wildcard resource grant was added. The role that can update Nitro code/configuration and replace its full policy is trusted control-plane authority; its protected OIDC trust and effective IAM/permissions-boundary/SCP controls must be independently reviewed. A resource policy cannot protect itself from that trusted policy administrator.

### Invocation-policy migration and activation runbook

Do not run `terraform apply`, deploy, or enable the application gate as part of implementation or review. An authorized operator must perform these steps after reviewing the exact release and live AWS state:

1. Freeze concurrent deployment. Securely back up Terraform state and inspect the complete live Nitro policy, all function versions/aliases and their policies, function URLs, triggers, and effective identity policies/permissions boundaries/SCPs. Confirm only the intended HTTP API should invoke Nitro and identify every trusted principal able to update function code/configuration or resource policies. Stop on unknown paths, extra statements, unexpected aliases, or unreviewed privilege.
2. Review a fresh plan and the current `aws_lambda_permission.api` state address. Remove the old resource from Terraform state without destroying its live permission (`terraform -chdir=infra state rm aws_lambda_permission.api`), then import the existing policy into the full-policy resource (`terraform -chdir=infra import aws_lambda_resource_policy.api arn:aws:lambda:<region>:<account-id>:function:<project>-<environment>-nitro`). These state operations do not alter the live policy. Do not manage the same function policy with both Terraform resource types.
3. Review the resulting plan. It must update the imported full policy in place to the complete API Gateway allow plus explicit denies; it must not destroy the live permission, delete the policy, replace the function, or remove unrelated routes/resources. `PutResourcePolicy` atomically replaces the whole policy. Keep the readiness variable false. If the import or plan differs from this expectation, stop and restore state from the secure backup before any apply.
4. Only after a separately authorized apply, independently read the actual policy and effective identity permissions. Verify the API Gateway principal and exact API ID/account/`$default` stage allow; explicit denial for absent/mismatched source, direct IAM invocation, other services, and qualified/unqualified function ARNs; no URL/alternate trigger; and no unapproved principal able to edit code/config/policy or IAM trust. Exercise an authorized API Gateway invocation and negative direct/qualified invocation in an isolated AWS environment. Terraform tests and IAM mocks are not proof of effective live enforcement.
5. Keep the GitHub `production` environment variable `RESEARCH_TRUSTED_LAMBDA_INGRESS_ENABLED` unset or `false` until those checks pass and a maintainer records explicit GO. An authorized operator may then set it to `true` and start a separately reviewed deployment. Both jobs use this persistent setting; an absent value defaults to `false` and any value other than lowercase `true` or `false` fails the plan. The apply job rejects a setting changed since planning: start a new deployment and review its plan instead. Terraform applies the saved plan, not a new value at apply time. After activation, issue a short-lived production read-only token, verify one bounded MCP search, revoke the token, and confirm it no longer authenticates. A live write/photo test requires separate operator approval below.

Rollback the application feature by setting the GitHub `production` environment variable `RESEARCH_TRUSTED_LAMBDA_INGRESS_ENABLED` to `false` (or removing it) and starting a new, reviewed deployment; retain the restrictive full Lambda policy. Changing the variable alone does not change an already deployed Lambda. Do not delete the policy or restore the legacy allow-only `aws_lambda_permission` as a rollback, because that would remove the explicit denies. Any retirement of the full-policy resource requires a separately reviewed migration and policy replacement.

The operator review is still required: source tests cover the expected allow/deny logic, but only the live account can establish the actual policy, effective IAM and organization controls, and absence of additional principals or invocation paths. No live AWS policy, identity, or invocation verification was performed.

### Readiness gate

Proceed to a production read-only smoke test only after the policy migration, independent live verification, explicit maintainer GO, exact reviewed release, and protected deployment are complete. Verify the deployed release in Actions, `GET https://kerkrader.nl/api/health`, and `GET https://kerkrader.nl/api/health/database` (both must return `200`; these endpoints alone do not prove research readiness). Confirm the production admin and API routes use `https://kerkrader.nl`, CloudFront forwards `Authorization`, disables `/api/*` caching, and the API response is not publicly cacheable. Direct HTTPS API Gateway ingress is an approved path.

Before any token is issued, review the implementation and live configuration against all of these conditions:

- The existing `research-integrations` table is active, encrypted, TTL-enabled and protected from deletion; Lambda can perform only the exact table operations required by the repository. Confirm the deployed value of `NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE` resolves to that table, without printing secret values.
- The implementation contract uses the separate secret `kerkrader/production/research-token-pepper` with JSON field `NUXT_RESEARCH_TOKEN_PEPPER`; its value must be stable, random and at least 32 characters, consistent across every Nitro Lambda instance, distinct from local/admin-session secrets, and never regenerated on release. After the implementation is merged, bootstrap the secret through the protected Secrets Manager console or another approved secure input flow. Do not pass the value as an AWS CLI argument, print it, or copy it into Terraform inputs, plans, state, build artifacts, CI, output or logs. Terraform may reference secret metadata, but must not read or store the value. Confirm runtime `secretsmanager:GetSecretValue` is restricted to that exact secret ARN and that missing/invalid secret configuration fails closed.
- Do not issue research tokens until the full policy is independently verified and the maintainer explicitly approves enabling the readiness gate. `NUXT_APP_URL` must match the exact HTTPS site origin. Confirm outbound DNS/HTTPS access to the allowlisted Wikimedia hosts; if Lambda is VPC-attached, verify its approved egress path.
- Confirm church writes remain draft-only, media access remains limited to generated `media/churches/*` keys, CloudFront OAC is the read path, and the separate five-minute cleanup worker and unresolved-cleanup alarm are active and monitored. Verify the exact deployed IAM/runtime configuration and a fresh private Terraform plan; stop on drift, unexpected changes, replacement, deletion, missing permissions or an unreviewed privilege increase.
- Verify that both token-issuance preflight and token generation fail closed when the pepper, research table or transport readiness is missing, and that issuance succeeds only with the stable configured pepper and verified Lambda boundary. The default Terraform configuration leaves the path disabled, so expect `503` and no token until the separate activation after independent verification and maintainer GO. Pepper rotation invalidates existing service tokens; because the runtime cache lasts up to five minutes, rotation requires a separate approved procedure that accounts for cache convergence. It is not a smoke-test or release step. Issue replacement service tokens and revoke old tokens for routine client rotation.

**#70 remains an operator gate.** PR #71 merged the size-bounded managed-policy configuration to `release/0.2`, but that does not prove the exact release branch contains the change or the live deployment-role migration and permissions are complete. Before relying on the production workflow, verify the selected release branch, follow the staged inventory, attach/verify, simulation and legacy-policy removal procedure above, and review a fresh full plan against existing locked state. Do not proceed if the role state, policy equivalence, attachment quota, permissions simulations or plan cannot be verified.

### Windows smoke test

Use the pinned Node.js/npm versions in `package.json`, the supported Windows desktop client and the packaged local stdio plugin. Follow [Local MCP setup](MCP_LOCAL_POC.md) for client installation details, but run this production procedure only after the readiness gate above, including the independent ingress/provenance GO. Until then, do not issue a production research token or attempt even a read-only production smoke test. Do not use the local API, a localhost URL, environment-variable credential mode, direct AWS access from MCP, or a redirecting URL.

1. **Read-only first.** In the production admin portal, issue a one-day token (`expiresInDays=1`) with exactly `churches:read` and no write scopes. Copy it only into the masked `npm run mcp:setup` prompt; explicitly select production and `https://kerkrader.nl`. The setup verification must succeed before it replaces any prior stored credential. Run `npm run mcp:status` to check the local protected store; this is not a live authenticated health check. Restart the desktop client, inspect the actual MCP call, and perform one bounded `search_churches` call with `limit: 1`. Confirm the response is from the expected production site, contains at most one result, has no secret or token material, and is not publicly cacheable. Do not send write requests in this phase. Confirm the token's admin metadata shows only `churches:read`; server-side scope-denial tests must pass before any live write test.
2. **Separate write approval.** Do not continue unless a maintainer separately approves one live draft smoke test. If the approval explicitly includes a live forbidden-write check, first make exactly one valid `create_church_draft` request using the read-only token and genuinely researched data. Expect HTTP `403` with the missing-scope result and verify no record was created. If the request succeeds, treat that as the one permitted test draft, stop, and do not issue another create request. Otherwise, issue a new one-day token with only `churches:read` and `churches:create-draft`; add `media:import` only if a verified, appropriately licensed Commons image is part of the approved test. Do not grant `churches:update-draft` or `research:write` unless a specific approved check requires them. Use accurate, genuinely researched church data, not a fabricated church or placeholder coordinates. Create at most one identifiable draft, record its returned ID/version in a restricted operator evidence record, and confirm in admin that it remains a draft and is not publicly playable. If a live scope-denial probe is explicitly included in the approval, target only this same draft and stop if any unapproved change succeeds. For an approved photo check, import at most one Commons-confirmed supported-license original, then verify author, attribution, license, primary-photo selection and version in admin. Never publish.
3. **Retry, revoke and clean up.** If a write times out, reconcile the draft and media state in admin first; only retry the identical operation with its original idempotency key and version when its outcome is known to be safe. Confirm no duplicate draft/photo and inspect audit/cleanup status. Revoke the test token in admin, then confirm a subsequent bounded read using it is rejected; token revocation is separate from local credential removal. If rotating the client token, configure and verify the replacement before revoking the old token. Remove the Windows stored credential with `npm run mcp:remove`. Use only the supported human admin workflow to remove or retain the unpublished test draft under the approved retention policy; do not delete DynamoDB records or S3 objects directly. Verify any media cleanup intent completes and no unresolved cleanup alarm remains.

Record only the release tag/commit, time, endpoint, expected HTTP outcomes, token scope/expiry and non-secret test-record identifiers. Never record the token, pepper, secret JSON, raw authenticated responses or credentials in shell history, screenshots, issue comments, logs or test artifacts. Stop immediately for a release/origin mismatch, redirect, non-200 health check, token issuance/configuration failure, unexpected scope, cacheable protected response, unexpected mutation, duplicate, permission error, unverified license, cleanup failure or exposure of sensitive data. Save a sanitized result and request maintainer review; do not troubleshoot by widening scopes, changing production configuration or retrying writes.

This procedure authorizes no deployment, Terraform apply, production mutation, content import or batch. Production write testing requires its separate explicit approval and is limited to the single draft above. Bulk research validation remains in [#35](https://github.com/Sander-HST/kerkrader/issues/35) and must use local/test data; never run a production batch as part of this readiness or smoke test.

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

## Deployment-role managed-policy migration (operator only)

The existing hotfix PR targets `release/0.2`. A maintainer must review and merge it there, then forward-port the specific reviewed commits to `main` while preserving newer work. The agent does not merge, change other branches, tag, or apply. This migration is separate from releasing and from any other IAM bootstrap.

The retained `data.aws_iam_policy_document.github_deploy` is the SID baseline, not a deployed inline policy. `locals.github_deploy_policy_groups` partitions its statements into `control_plane`, `data_control`, `delivery`, and `runtime`; `aws_iam_policy.github_deploy` and `aws_iam_role_policy_attachment.github_deploy` use those keys. The fifth policy and attachment, `aws_iam_policy.github_deploy_policy_read` and `aws_iam_role_policy_attachment.github_deploy_policy_read`, add only `iam:GetPolicy` and `iam:GetPolicyVersion` on the exact five deployment-policy ARNs so Terraform can refresh them. Apart from those reads, the intended permissions are unchanged. The baseline contains **no explicit Deny**; the role's inability to mutate IAM or directly access protected data is implicit denial, not an explicit guard. Other applicable policies, boundaries, SCPs and resource policies still matter.

The old `aws_iam_role_policy.github_deploy` is absent from the final configuration. **Do not start with a full apply:** it could delete the orphan inline policy before replacements are attached. A first-ever bootstrap with no existing deployment role or legacy inline policy may instead apply a reviewed initial full plan containing all five attachments. If AWS and state disagree, stop and arrange authorized reconciliation; do not assume the role is new.

### Inventory and compare

Use the reviewed release commit, an MFA-backed human admin profile, and the same initialized remote backend and key as above. Check `aws sts get-caller-identity`; stop unless the account and identity are correct. Check every Terraform and AWS command succeeds, including pagination; stop on errors or incomplete output. Do not use the GitHub role, disable state locking, alter the state key, or reuse a saved plan after any state/configuration change. Keep state, plans and inventory private; never publish them or credentials as artifacts.

```powershell
aws login --profile kerkrader --region eu-west-1
$env:AWS_PROFILE = "kerkrader"
aws sts get-caller-identity
terraform -chdir=infra state list
terraform -chdir=infra state show aws_iam_role.github_deploy
terraform -chdir=infra state show aws_iam_role_policy.github_deploy
$roleArn = (terraform -chdir=infra output -raw github_deployment_role_arn).Trim()
$roleName = ($roleArn -split '/')[-1]
aws iam get-role --role-name $roleName
aws iam list-role-policies --role-name $roleName
aws iam list-attached-role-policies --role-name $roleName
aws service-quotas get-service-quota --service-code iam --quota-code L-0DA4ABF3 --region us-east-1
aws iam get-account-summary --query 'SummaryMap.AttachedPoliciesPerRoleQuota'

$inline = (aws iam list-role-policies --role-name $roleName --output json | ConvertFrom-Json).PolicyNames
$inlineSize = 0
foreach ($name in $inline) {
  $result = aws iam get-role-policy --role-name $roleName --policy-name $name --output json | ConvertFrom-Json
  $result
  $size = ($result.PolicyDocument | ConvertTo-Json -Depth 100 -Compress).Length
  $inlineSize += $size
  "Inline $name`: $size characters (conservative)"
}
"Inline aggregate: $inlineSize / 10240 characters; headroom: $(10240 - $inlineSize)"
$attached = (aws iam list-attached-role-policies --role-name $roleName --output json | ConvertFrom-Json).AttachedPolicies
foreach ($policy in $attached) {
  $details = aws iam get-policy --policy-arn $policy.PolicyArn --output json | ConvertFrom-Json
  $version = aws iam get-policy-version --policy-arn $policy.PolicyArn --version-id $details.Policy.DefaultVersionId --output json | ConvertFrom-Json
  $details
  $version
  $size = ($version.PolicyVersion.Document | ConvertTo-Json -Depth 100 -Compress).Length
  "Managed $($policy.PolicyArn): $size / 6144 characters; headroom: $(6144 - $size)"
}
```

`state show` of the old address fails if it is absent; investigate rather than treating that failure as proof AWS has no inline policy. Check the returned trust document still has the exact configured federated OIDC provider ARN, subject `repo:Sander-HST@244898903/kerkrader@1486887807:environment:production` and STS audience. Inventory **all** inline documents and attached managed policies, including their actual default versions, not just the Terraform baseline. Compare the candidate full union of the four grouped documents and read policy against the actual existing union: production may have only an older release's partial permissions. Explicitly review and approve every added, removed or changed grant, resource, condition and SID; the intended addition is only `iam:GetPolicy` and `iam:GetPolicyVersion` on the exact five managed-policy ARNs and requires explicit approval. Preserve any explicit denies found in the actual old policies before attaching allows; do not infer their absence from the repository baseline. Do not proceed if equivalence and intentionally approved differences cannot be established.

Check current attachments plus five new attachments against the account's actual quota; count already-attached new policies only once. Quota code `L-0DA4ABF3` is managed policies per role. The historical default was 10; the account's actual quota controls. Verify each candidate managed policy is within IAM's 6,144-character limit and the aggregate inline policies within 10,240 characters, excluding whitespace. The compact JSON counts above conservatively include any whitespace inside strings; verify exact IAM counts if the conservative bound exceeds a limit. Use the same approach on each fully resolved candidate plan document before Stage 1 and on actual default versions after it; inspect plans for unknown values. Stop if quota, sizes, comparisons or dependencies cannot be verified.

Offline tests rendered the policies with the real AWS provider using 255-character table names, a 512-character secret name, a 12-digit account, 63-character bucket names and representative resource IDs. These are fixture measurements, not live production evidence:

| Managed policy | Characters | Headroom to 6,144 |
| --- | ---: | ---: |
| `control_plane` | 3,562 | 2,582 |
| `data_control` | 3,843 | 2,301 |
| `delivery` | 3,106 | 3,038 |
| `runtime` | 3,247 | 2,897 |
| policy-read | 644 | 5,500 |

The same fixture rendered inline policies of 3,425 characters for Lambda, 440 for the map publisher and 1,296 for cleanup; the configured deployment role has no inline policy. Actual AWS inventory still determines the applicable aggregate per role.

### Stage 1: attach only

Create a fresh private saved plan with **only attachment targets**; Terraform includes managed policies through their dependencies but should not select the orphan inline deletion:

```powershell
terraform -chdir=infra plan -input=false `
  -target=aws_iam_role_policy_attachment.github_deploy `
  -target=aws_iam_role_policy_attachment.github_deploy_policy_read `
  -out=iam-attach.tfplan
terraform -chdir=infra show -no-color iam-attach.tfplan
```

Review the entire plan, including policy documents, unknown values and dependencies. It must contain only the intended managed-policy and attachment creations: **no deletes, replacements, inline-policy changes, role/trust changes or unrelated resources**. Resource-ID references can pull in other infrastructure; if they do, stop and resolve ordering through a separately reviewed operator plan, not this apply. After explicit approval, apply only this freshly reviewed saved plan with the admin identity:

```powershell
terraform -chdir=infra apply -input=false iam-attach.tfplan
terraform -chdir=infra state list
terraform -chdir=infra state show 'aws_iam_policy.github_deploy["control_plane"]'
terraform -chdir=infra state show 'aws_iam_policy.github_deploy["data_control"]'
terraform -chdir=infra state show 'aws_iam_policy.github_deploy["delivery"]'
terraform -chdir=infra state show 'aws_iam_policy.github_deploy["runtime"]'
terraform -chdir=infra state show aws_iam_policy.github_deploy_policy_read
terraform -chdir=infra state show 'aws_iam_role_policy_attachment.github_deploy["control_plane"]'
terraform -chdir=infra state show 'aws_iam_role_policy_attachment.github_deploy["data_control"]'
terraform -chdir=infra state show 'aws_iam_role_policy_attachment.github_deploy["delivery"]'
terraform -chdir=infra state show 'aws_iam_role_policy_attachment.github_deploy["runtime"]'
terraform -chdir=infra state show aws_iam_role_policy_attachment.github_deploy_policy_read
```

Repeat the AWS inventory commands above. Confirm the old inline document remains attached, all five intended managed policies are attached, and the actual default-version documents and sizes match the reviewed candidates and approved effective union. IAM is eventually consistent: wait and retry read-only inventory and simulations at bounded intervals (for example 10 seconds, at most six attempts); stop for investigation if results do not converge. Verify other attached/inline policies and the role trust remain unchanged. Complete the simulations below **before** removing the old policy.

### Simulate representative permissions

The old inline policy can mask a missing grant in the replacement policies. Therefore run each check both against the principal **and** against the actual candidate documents with that old inline document excluded. Include all other attached and inline policies in the custom simulation, including any denies; if the simulator's policy count/size limits prevent this, stop and arrange a separately reviewed equivalent simulation rather than skipping it. Use exact ARNs from state, Terraform outputs, and the AWS inventory. Set the following values from those verified results; the example object keys are harmless test names, and simulation does not perform the actions:

```powershell
$accountId = (aws sts get-caller-identity --query Account --output text).Trim()
$stateBucket = "kerkrader-terraform-state-$accountId"
$siteBucket = (terraform -chdir=infra output -raw site_bucket_name).Trim()
$mediaBucket = (terraform -chdir=infra output -raw media_bucket_name).Trim()
$mapsBucket = (terraform -chdir=infra output -raw maps_bucket_name).Trim()
$distributionId = (terraform -chdir=infra output -raw cloudfront_distribution_id).Trim()
$churchesTable = (terraform -chdir=infra output -raw churches_table_name).Trim()
$challengesTable = (terraform -chdir=infra output -raw challenges_table_name).Trim()
$runtimeRoleArn = Read-Host "Exact Nitro execution role ARN from Terraform state"
$cleanupRoleArn = Read-Host "Exact cleanup execution role ARN from Terraform state"
$mapRoleArn = (terraform -chdir=infra output -raw github_map_publisher_role_arn).Trim()
$boundaryArn = Read-Host "Exact runtime boundary policy ARN from Terraform state"
$secretArn = Read-Host "Exact admin secret ARN from metadata"
$policyArns = @(
  (Read-Host "Exact control_plane policy ARN"),
  (Read-Host "Exact data_control policy ARN"),
  (Read-Host "Exact delivery policy ARN"),
  (Read-Host "Exact runtime policy ARN"),
  (Read-Host "Exact policy-read policy ARN")
)
if (($policyArns | Select-Object -Unique).Count -ne 5 -or
    @($policyArns | Where-Object { $_ -notin $attached.PolicyArn }).Count -ne 0) {
  throw "Expected five distinct, verified attached policy ARNs"
}
$legacyName = Read-Host "Exact old inline policy name from AWS and Terraform state"
if ($legacyName -notin $inline) { throw "Legacy inline policy not found" }
$policyDocs = @()
foreach ($policy in $attached) {
  $details = aws iam get-policy --policy-arn $policy.PolicyArn --output json | ConvertFrom-Json
  $version = aws iam get-policy-version --policy-arn $policy.PolicyArn --version-id $details.Policy.DefaultVersionId --output json | ConvertFrom-Json
  $policyDocs += ($version.PolicyVersion.Document | ConvertTo-Json -Depth 100 -Compress)
}
foreach ($name in $inline | Where-Object { $_ -ne $legacyName }) {
  $document = aws iam get-role-policy --role-name $roleName --policy-name $name --output json | ConvertFrom-Json
  $policyDocs += ($document.PolicyDocument | ConvertTo-Json -Depth 100 -Compress)
}
function Test-DeploymentPermissions([string[]]$actions, [string[]]$resources) {
  aws iam simulate-principal-policy --policy-source-arn $roleArn --action-names $actions --resource-arns $resources
  aws iam simulate-custom-policy --policy-input-list $policyDocs --action-names $actions --resource-arns $resources
}

Test-DeploymentPermissions @("s3:GetObject","s3:PutObject","s3:DeleteObject") @("arn:aws:s3:::$stateBucket/kerkrader/production/terraform.tfstate.tflock")
Test-DeploymentPermissions @("s3:GetObject","s3:PutObject","s3:DeleteObject") @("arn:aws:s3:::$stateBucket/kerkrader/production/terraform.tfstate")
Test-DeploymentPermissions @("s3:GetObject","s3:PutObject","s3:DeleteObject") @("arn:aws:s3:::$stateBucket/kerkrader/production/deployments/simulation.zip", "arn:aws:s3:::$siteBucket/simulation.html")
Test-DeploymentPermissions @("lambda:GetFunction","lambda:UpdateFunctionCode") @("arn:aws:lambda:eu-west-1:${accountId}:function:kerkrader-production-nitro")
Test-DeploymentPermissions @("cloudfront:CreateInvalidation") @("arn:aws:cloudfront::${accountId}:distribution/$distributionId")
Test-DeploymentPermissions @("iam:GetPolicy","iam:GetPolicyVersion") $policyArns
Test-DeploymentPermissions @("iam:PassRole") @($runtimeRoleArn, $cleanupRoleArn)
Test-DeploymentPermissions @("secretsmanager:DescribeSecret") @($secretArn)
Test-DeploymentPermissions @("dynamodb:DescribeTable","dynamodb:DescribeContinuousBackups","dynamodb:UpdateContinuousBackups") @("arn:aws:dynamodb:eu-west-1:${accountId}:table/$challengesTable")

Test-DeploymentPermissions @("iam:UpdateAssumeRolePolicy","iam:PutRolePolicy","iam:DeleteRolePolicy","iam:AttachRolePolicy","iam:DetachRolePolicy") @($roleArn, $runtimeRoleArn, $cleanupRoleArn, $mapRoleArn)
Test-DeploymentPermissions @("iam:PutRolePermissionsBoundary","iam:DeleteRolePermissionsBoundary") @($runtimeRoleArn, $cleanupRoleArn)
Test-DeploymentPermissions @("iam:CreatePolicyVersion","iam:SetDefaultPolicyVersion","iam:DeletePolicyVersion","iam:DeletePolicy") ($policyArns + $boundaryArn)
Test-DeploymentPermissions @("dynamodb:GetItem","dynamodb:PutItem","dynamodb:DeleteItem") @("arn:aws:dynamodb:eu-west-1:${accountId}:table/$churchesTable")
Test-DeploymentPermissions @("secretsmanager:GetSecretValue") @($secretArn)
Test-DeploymentPermissions @("s3:GetObject","s3:PutObject","s3:DeleteObject") @("arn:aws:s3:::$mediaBucket/media/churches/simulation.webp", "arn:aws:s3:::$mapsBucket/maps/tiles/simulation.pmtiles")
```

Expect all lock, bundle, site, Lambda, invalidation, PassRole, metadata, challenge-table control-plane and five managed-policy read checks allowed; for state expect Get/Put allowed and Delete denied. Expect all IAM mutation, table-item, secret-value, media-object and map-object checks denied. Also simulate representative other game tables with their exact ARNs. Investigate every unexpected result before proceeding. The custom simulation omits the role's permissions boundary and external controls; principal simulation may omit SCP, resource-policy or context effects. Neither is proof of effective access or a replacement for a separately authorized deployment-role refresh. No live AWS inventory, simulation or apply was performed by the coding agent.

### Stage 2: remove the old inline policy

After verification and separate approval, confirm the old inline address in state corresponds to the actual old AWS role and policy, then create and review a **fresh targeted plan** against the same locked state. An offline Terraform 1.17.3 test with built-in `terraform_data` resources verified that targeting an attachment excludes an orphan and targeting the removed address selects its deletion; this is not a live AWS test.

```powershell
terraform -chdir=infra state show aws_iam_role_policy.github_deploy
terraform -chdir=infra plan -input=false `
  -target=aws_iam_role_policy.github_deploy `
  -out=iam-remove-inline.tfplan
terraform -chdir=infra show -no-color iam-remove-inline.tfplan
```

Apply it only if its sole resource change is deletion of `aws_iam_role_policy.github_deploy`; no managed-policy, attachment, role, trust, dependency or unrelated release changes are allowed. Otherwise stop. If AWS has the old policy but state lacks it, stop for explicitly approved reconciliation/import; never blindly delete it. Do not use the Stage 1 plan:

```powershell
terraform -chdir=infra apply -input=false iam-remove-inline.tfplan
```

Repeat inventory after deletion and confirm the old inline policy is absent in both AWS and state. Rebuild `$inline`, `$attached` and `$policyDocs` from that inventory and repeat both simulations, omitting the pre-removal legacy-presence check. Then review a new full plan for remaining separately authorized release changes. A release may legitimately contain other deltas, but they are not authorized by this migration.

If Stage 1 partially fails, keep the old inline policy and any already-created attachments in place. Re-inventory AWS and state, check default versions and quota, then review a fresh attach-only plan; never detach working new policies or recreate the role as a shortcut. If removal or state reconciliation fails, stop and inspect both AWS and locked remote state before choosing an independently reviewed recovery; never overwrite state or reuse a stale plan.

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
