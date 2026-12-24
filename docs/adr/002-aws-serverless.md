# ADR-002: AWS serverless deployment

- **Status:** Accepted (configured; deployment unverified)

## Context

Terraform defines a Nitro Lambda, API Gateway HTTP API, DynamoDB, private S3 hosting, CloudFront, Route 53, and ACM. The deployment workflow builds Lambda and static artifacts and uses GitHub Actions OIDC.

## Decision

Use one Nitro AWS Lambda behind API Gateway for server routes, with static frontend assets on private S3 behind CloudFront. Route `/api/*` through CloudFront to the API.

## Alternatives considered

- A separately managed application server is not configured in the repository.

## Consequences

- Static assets and API have separate origins and deployment artifacts.
- Deployment requires AWS OIDC configuration and a separately bootstrapped Terraform state bucket.
- Checked-in configuration is not evidence that production resources are live.
