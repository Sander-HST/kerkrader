# ADR-004: Terraform for infrastructure

- **Status:** Accepted

## Context

The `infra/` directory contains Terraform definitions for application and deployment infrastructure. CI formats, initializes without a backend, and validates these definitions.

## Decision

Manage the configured AWS application infrastructure with Terraform and use a separately bootstrapped S3 bucket for remote state.

## Alternatives considered

- Another infrastructure-as-code tool is not configured in the repository.

## Consequences

- Changes require formatting and validation before review.
- Live plans/applies require explicit authorization; safe local validation uses `-backend=false`.
- State-bucket bootstrap and production variables are external prerequisites.
