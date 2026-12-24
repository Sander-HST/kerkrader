# ADR-006: Typed game provider abstraction

- **Status:** Accepted

The original mock described below has since been replaced by an API-backed provider for local gameplay; the provider boundary remains in use.

## Context

`app/game/models.ts` defines a `GameProvider` interface whose operations can return values or promises. `app/composables/useDailyGame.ts` consumes it, and `app/game/mockProvider.ts` implements the current provider.

## Decision

Keep gameplay operations behind a typed provider contract so the UI can support both the synchronous mock and a future asynchronous API-backed provider.

## Alternatives considered

- Calling the mock implementation directly from each page/component is not the current pattern.

## Consequences

- Provider implementations should preserve the contract and behavior expected by the composable.
- The mock is not production-safe because it includes answer data and computes scores in the browser.
- API contract changes must be coordinated with backend implementation.
