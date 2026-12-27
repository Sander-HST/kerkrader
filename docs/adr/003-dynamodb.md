# ADR-003: DynamoDB on-demand and DynamoDB Local

- **Status:** Accepted

## Context

Terraform configures the churches table with `PAY_PER_REQUEST`. Docker Compose, a table initializer, runtime configuration, and an integration test provide a DynamoDB Local development path.

## Decision

Use DynamoDB on-demand for the configured AWS table and DynamoDB Local for local development and integration testing.

## Alternatives considered

- A different database or local emulator is not configured in the repository.

## Consequences

- Local and production endpoints are selected through runtime configuration.
- Local credentials are development-only; production access must use the Lambda role.
- The church catalog and authoritative sessions are separate tables; session items have an expiresAt TTL attribute. Production provisioning is unverified.
