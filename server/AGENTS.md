# Backend guidance

Follow the root [AGENTS.md](../AGENTS.md) and [Architecture](../docs/ARCHITECTURE.md).

- Implement APIs as Nitro event handlers in `api/`; follow existing H3/Nitro helpers and keep request/response shapes typed.
- Validate path parameters, body shape, coordinate ranges, dates, and legal game transitions on the server before persistence or scoring. Return explicit, appropriate HTTP errors for invalid input; do not return success-shaped placeholders.
- Keep answer coordinates, church identities before reveal, scoring, and authoritative game state on the server. Never trust a client-provided score, answer, round index, or session transition.
- Keep DynamoDB operations behind `repositories/` and use the shared client in `utils/dynamodb.ts`. Use runtime configuration; do not hard-code table names, endpoints, or credentials in handlers.
- Preserve least privilege: request only required table actions and avoid logging secrets, sensitive request bodies, or unrevealed answers.
- The DynamoDB document client is initialized at module scope for Lambda execution-environment reuse. Do not create a new client per request without a concrete lifecycle reason; ensure resources are closed in standalone scripts/tests.
- Coordinate changes to the game contract in `app/game/models.ts` with frontend owners. The server does not yet have a complete game/session repository or server-backed provider; document implementation status accurately.
