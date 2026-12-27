# ADR-003: DynamoDB on-demand and DynamoDB Local

- **Status:** Accepted

## Context

The churches table is configured with `PAY_PER_REQUEST`. Docker Compose, a table initializer, runtime configuration, and integration tests provide a DynamoDB Local development path. Admin and game sessions use separate tables; date-keyed challenge publication adds a dedicated table without a TTL or secondary index.

## Decision

Use DynamoDB on-demand for configured AWS tables and DynamoDB Local for local development and integration testing. See [ADR-008](008-daily-challenge-publication.md) for the daily challenge item schema and production table permissions.

## Alternatives considered

- A different database or local emulator is not configured in the repository.

## Consequences

- Local and production endpoints are selected through runtime configuration.
- Local credentials are development-only; production access must use the Lambda role.
- The church catalog, authoritative sessions, and date-keyed daily challenges are separate tables; session items have an `expiresAt` TTL attribute, while challenge records do not expire. Production provisioning for challenge storage is an infrastructure-owner follow-up and remains unverified.
