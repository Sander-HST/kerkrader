# ADR-008: Date-keyed daily challenge publication

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

Daily challenges were computed by rotating the enabled church catalog for each Europe/Amsterdam date. That made new games sensitive to catalog changes and provided no private admin workflow for scheduling a specific ordered set of churches.

## Decision

Store manual items under `YYYY-MM-DD` in a dedicated `daily-challenges` DynamoDB table with string partition key `id`. Items are versioned and have `draft` or `published` status. Draft writes use conditional version checks; publication validates five unique available churches and their finalized photo metadata, copies the required prompt/reveal/scoring fields and selected thumbnail keys into a private snapshot, then uses one DynamoDB transaction to condition-check each church's availability/version and conditionally change the challenge item to `published`. Published items are immutable, including future dates; corrections require a separate human product decision rather than replacing a challenge.

The public daily endpoint uses the published snapshot only for the current Amsterdam date and continues to return its existing safe challenge/prompt contract. If no published item exists, it generates a selection and stores the frozen snapshot under `YYYY-MM-DD#automatic`, leaving any manual draft intact. Manual and automatic publication use transactional cross-key conditions so only one can win; readers use a consistent read of the winner. Invalid published snapshots fail closed. Game sessions keep their own gameplay-only snapshot so later catalog changes cannot alter prompt, reveal, or scoring data. Pre-migration sessions without a snapshot keep the existing lazy catalog backfill behavior.

`NUXT_DYNAMODB_CHALLENGES_TABLE` selects the table and defaults to `daily-challenges`. Local initialization creates the table idempotently; it has no TTL and needs no secondary index. The production table must be on-demand with `id` (String) as its partition key. The Nitro Lambda needs `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:Scan`, and `dynamodb:ConditionCheckItem` on the challenge table, plus `dynamodb:ConditionCheckItem` on the church table. The challenge-table condition checks protect manual and automatic records against concurrent publication; the church checks guard the selected catalog versions. AWS authorizes the constituent transaction operations rather than a `dynamodb:TransactWriteItems` IAM action; see [AWS transaction IAM guidance](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html).

The admin church list reports the number of published challenge dates containing each church and the most recent such date. These are schedule-usage metrics, not player counts or evidence that a challenge was actually played.

Local placeholder photos are publishable only for the five stable legacy seed fixture IDs when explicit DynamoDB Local mode is enabled. Non-local publication requires an available church with valid coordinates and a selected or primary finalized photo whose key and attribution metadata satisfy the church catalog rules.

## Alternatives considered

- Keep computing all dates from the live catalog: rejected because the selected set could change after publication.
- Store only church IDs and resolve them at play time: rejected because edits, archival, and media changes could alter a published puzzle.
- Modify an existing published date with optimistic versioning: rejected for the MVP because even future publications should not be replaceable once shared or cached.
- Add play counters from active game sessions: rejected because session TTL and anonymous retries do not provide durable or idempotent play analytics.

## Consequences

- Date validation and current-day selection use the shared Europe/Amsterdam date helper; calendar arithmetic uses date-only `YYYY-MM-DD` values.
- Calendar and usage lookups scan a small dedicated table. If publication volume requires indexed queries, that is a later measured optimization.
- Production availability depends on the infrastructure owner creating the table and configuring its scoped Lambda permissions and runtime name.
