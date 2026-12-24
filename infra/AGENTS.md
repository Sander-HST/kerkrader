# Infrastructure guidance

Follow the root [AGENTS.md](../AGENTS.md) and [Architecture](../docs/ARCHITECTURE.md).

- Terraform under this directory is the source for configured AWS resources. Follow existing resource naming, variables, tags, provider aliases, and `terraform fmt` formatting.
- Preserve the configured boundaries: one Nitro Lambda, API Gateway HTTP API, on-demand DynamoDB, private S3 origin, CloudFront, Route 53, ACM in `us-east-1`, and GitHub Actions OIDC.
- Scope IAM to the required principal, actions, and resources. Keep AWS region, table, concurrency, timeouts, and throttles configurable using existing variables where appropriate.
- Keep resource choices cost-conscious. Budget alerts are notifications, not a hard spending cap.
- Remote Terraform state is stored in an externally bootstrapped S3 bucket; do not add credentials or state files. Use `terraform init -backend=false` for local validation.
- Safe validation commands are `terraform fmt -check -recursive infra`, `terraform -chdir=infra init -backend=false -input=false`, and `terraform -chdir=infra validate`.
- Never run `terraform apply`, destroy resources, change live resources, or deploy/publish without explicit authorization. A checked-in production workflow does not establish that the account is configured or a deployment is live.
