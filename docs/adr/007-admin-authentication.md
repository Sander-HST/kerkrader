# ADR-007: Admin authentication

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

The admin portal needs Google OIDC without adding public player accounts or exposing private data in a static build. The selected `nuxt-auth-utils` version no longer uses the requested `NUXT_SESSION_PASSWORD` and its Google handler does not provide the required PKCE and nonce protections. The application uses Nuxt 4.7.1 and serves static routes separately from Nitro `/api/*`.

## Decision

Use maintained `openid-client` for Google authorization-code OIDC with PKCE S256, state, and nonce. Require verified email and an exact server-side allowlist match. Store only the verified identity, expiry, and CSRF token in a distinct H3 sealed session cookie; do not persist OAuth tokens. Use Nuxt's private `NUXT_APP_SECRET` runtime value as the H3 session password, requiring at least 32 characters and recommending 32 random bytes encoded as hex.

Admin routes are public prerendered shells. OAuth callbacks, session checks, logout, and protected admin APIs remain under `/api/*`; each protected handler uses the centralized `requireAdmin(event)` check. Mutations require the configured same-origin `Origin` and session CSRF token.

## Alternatives considered

- `nuxt-auth-utils`: its supported session secret differs from the requirement, and the built-in Google handler does not implement PKCE and nonce checks.
- A custom OIDC implementation: rejected because protocol and token validation should remain in a maintained OIDC library.
- Server-rendered private admin pages: incompatible with static S3 routing and would risk exposing private content in generated output.

## Consequences

- Local and production OAuth clients must register exact callbacks `http://localhost:3000/api/auth/callback` and `https://kerkrader.nl/api/auth/callback`, respectively.
- Production references an operator-populated Secrets Manager secret for the stable session secret, Google client credentials, and allowlist. Values are fetched only for admin authentication and cached for at most five minutes; failed refreshes fail closed. Terraform and deployment artifacts contain only the non-secret reference. The canonical HTTPS origin is configured separately. See [Deployment](../DEPLOYMENT.md) for bootstrap and rotation.
- `NUXT_APP_SECRET` is a deliberate deviation from the original `NUXT_SESSION_PASSWORD` request. Live AWS resources and Google configuration require separate operator authorization.
