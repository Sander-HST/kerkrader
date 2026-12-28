# Roadmap and implementation status

This is a status snapshot, not a second task backlog. Update milestone status when code or project planning changes; do not infer completion from a plan, Terraform configuration, or an unverified deployment.

## 1. Application foundation

- **Objective:** provide a maintainable Nuxt app and repeatable local development.
- **Deliverables:** Nuxt/Vue/TypeScript foundation, lint/typecheck/tests, map integration, local DynamoDB setup, CI validation.
- **Acceptance criteria:** dependencies install reproducibly; app runs locally; lint, typecheck, game tests, DB integration, build, and Terraform validation complete successfully in CI.
- **Dependencies:** none.
- **Status:** substantially present in repository configuration and source. CI defines the checks; use [Development](DEVELOPMENT.md) for prerequisites and validation commands.

## 2. Playable frontend MVP

- **Objective:** let a player complete a daily multi-round church-location challenge.
- **Deliverables:** Dutch landing, guessing and result pages; church clue/image presentation; historical map guesses; reveal, distance scoring, progress restore, and spoiler-free sharing.
- **Acceptance criteria:** player can complete all challenge rounds, revisit progress during the daily challenge, see correct answer and per-round result only after guessing, and share a result without church answers.
- **Dependencies:** application foundation and a defined provider contract.
- **Status:** local API-backed flow is implemented. Its five-record dataset repeats and imagery is placeholder art.

## 3. Church dataset and media

- **Objective:** provide an accurate, varied, legally usable daily church catalog.
- **Deliverables:** verified church records, researched clues and historical context, licensed photographs and attribution, stable identifiers and location data.
- **Acceptance criteria:** every published item has reviewed facts, permitted media usage, required attribution, usable image descriptions, and valid coordinates.
- **Dependencies:** product decisions on curation/geographic scope and image/map sourcing.
- **Status:** incomplete. Five local seed records exist, but all use the schematic placeholder image; the catalog repeats and is not a launch-ready content dataset.

## 4. Backend gameplay and persistence

- **Objective:** move answer validation and scoring out of the browser and persist the required data through server boundaries.
- **Deliverables:** validated daily challenge and guess endpoints, server-authoritative game transitions/scoring, appropriate repository/data model, explicit public response shapes and error behavior.
- **Acceptance criteria:** malformed and future-date requests are rejected; clients cannot choose answers/scores or repeat/skip transitions; unrevealed answers remain private; persistence works against local and configured DynamoDB.
- **Dependencies:** shared contract alignment, content model, and product decisions on session persistence.
- **Status:** implemented for local DynamoDB. The production sessions table, TTL configuration and scoped Lambda permissions are now defined in Terraform; provisioning is unverified.

## 5. Frontend/backend integration

- **Objective:** connect the playable UI to the server provider without exposing authoritative data.
- **Deliverables:** asynchronous API-backed `GameProvider`, compatible typed contracts, loading/error handling, removal of production reliance on mock answer data.
- **Acceptance criteria:** full daily game works through server calls; no answer coordinate or trusted score is shipped before reveal; game behavior has focused provider/API tests.
- **Dependencies:** backend gameplay, contract agreement, and dataset.
- **Status:** local API provider and server-authoritative progress are implemented. Production deployment remains unverified.

## 6. AWS deployment

- **Objective:** serve static Nuxt output and Nitro API on the configured AWS serverless architecture.
- **Deliverables:** Lambda build, HTTP API, on-demand DynamoDB, private S3, CloudFront, DNS/TLS, Terraform state configuration, OIDC deployment workflow.
- **Acceptance criteria:** authorized production deployment creates the intended resources, serves app and API through the custom domain, uses least-privilege IAM, and can be verified with smoke checks and operational alerts.
- **Dependencies:** backend/frontend integration, release-ready assets and data, separately bootstrapped state and GitHub/AWS configuration, explicit production authorization.
- **Status:** configured in Terraform and GitHub Actions, including the game sessions table and explicit release-only workflow. Live provisioning and deployment have not been verified.

## 7. Release readiness

- **Objective:** ship a safe, accessible, operationally supportable public MVP.
- **Deliverables:** production-quality content/assets, map provider/legal review, server-authoritative gameplay, tested responsive/accessibility experience, privacy/security review, deployment verification and support/rollback procedure.
- **Acceptance criteria:** release candidate passes relevant automated and manual checks; licensed content and map terms are approved; production smoke checks pass; limitations and operational ownership are documented.
- **Dependencies:** content, backend, integration, and authorized deployment milestones.
- **Status:** not complete; multiple preceding milestones remain partial or unverified.

## 8. Admin portal foundation

- **Objective:** provide a secure administrator entry point and reusable authorization boundary without changing anonymous gameplay.
- **Deliverables:** static Dutch admin shell and sign-in page; Google OIDC authorization-code flow with PKCE, state, and nonce; encrypted, separate admin session; exact verified-email allowlist; centralized API authorization and CSRF checks.
- **Acceptance criteria:** only verified allowlisted identities can establish a session; every protected request checks the current allowlist; session tampering/expiry and cross-origin mutations are denied; public static assets contain no private admin data.
- **Dependencies:** none for application implementation. Production runtime configuration remains an infrastructure-owner follow-up.
- **Status:** A1 application foundation and a secret-store-backed Lambda configuration are present in code. Production Google credentials, allowlist, app secret, and deployment remain unverified.

## 9. Admin church management

- **Objective:** let the administrator manage reusable church catalog records and legally sourced photos without directly editing DynamoDB or MinIO.
- **Deliverables:** authorized CRUD/search/filter/archive APIs; a Dutch responsive catalog UI with map and manual coordinates; draft/available/archived states; multiple sanitized, attributed WebP photos with primary selection and ordering; stable legacy seed compatibility; protection for active game snapshots.
- **Acceptance criteria:** mutations require server authorization and CSRF; new available records have valid coordinates and credited primary images; uploads are bounded and re-encoded before private-bucket storage; public gameplay retains its safe projections and archived records remain in existing games.
- **Dependencies:** A1 is merged. Daily challenge publication/scheduling, usage analytics, and production S3/CloudFront permission changes remain outside this milestone.
- **Status:** A2 application stages and scoped Lambda S3 permissions and CloudFront header forwarding are configured in code. A supported Nitro runtime plugin restores API Gateway v2 base64 bodies for authenticated photo uploads, and the actual Lambda archive passes the 3 MiB synthetic upload/Sharp smoke test. No production deployment is verified.

## 10. Netherlands vector tile foundation

- **Objective:** establish a repeatable nationwide OSM vector-tile build and publish its source-layer contract for downstream cartography work.
- **Deliverables:** pinned Planetiler profile, Netherlands PMTiles build and manifest, archive/sample validation, range-access smoke test, and ODbL/attribution guidance.
- **Acceptance criteria:** a verified full Netherlands archive covers all provinces and Wadden Islands; source provenance, actual resource/tile-size metrics, and byte-range access are recorded.
- **Dependencies:** none for the isolated profile and contract.
- **Status:** profile, build wrapper, fixture tests, archive validator, local range server, manual generation/publishing workflow, local PowerShell publisher, private map origin, and scoped publisher role are configured in code. The maintainer confirms the national archive passed validation and local byte-range checks; Terraform apply and production publication remain unverified. See [Cartography](CARTOGRAPHY.md).

## 11. Admin challenge management

- **Objective:** let the administrator compose, preview, and publish one immutable shared five-round challenge for a current or future Amsterdam date.
- **Deliverables:** protected date calendar and editor; ordered unique church/photo selections; optimistic draft and atomic publish operations; private frozen snapshots used by daily/start/resume/guess; schedule-based church usage metadata; local table setup and documented production table permissions.
- **Acceptance criteria:** malformed or stale writes and ineligible churches cannot publish; public responses expose only stable safe round prompts; published snapshots survive catalog changes; admin preview does not create a game session.
- **Dependencies:** merged A1 and A2; production provisioning, IAM bootstrap and reviewed content require operator action.
- **Status:** application implementation, challenge table and scoped Lambda permissions are configured in code. Production provisioning, content, and deployment remain unverified.

## 12. Challenge generation

- **Objective:** generate reviewable drafts and automatically freeze a missing current-day challenge without replacing manual work.
- **Deliverables:** bounded date-range generation and explicit bulk publication; shared server-side eligible-church selection; conditional missing-day publication.
- **Acceptance criteria:** fewer than five eligible churches fails closed; concurrent readers and publishers use one immutable snapshot; draft and published dates are not overwritten.
- **Status:** application implementation is present; production infrastructure and deployment remain unverified.

## 13. Admin integration and follow-up

- **Status:** isolated integration coverage connects mocked admin authentication, catalog and photo operations, publication, and anonymous five-round gameplay. Production routing, credentials, permissions, native image packaging in Lambda, and deployment remain infrastructure-owner verification items; the local fixture catalog is not release content.
- **Post-MVP:** richer analytics and per-church difficulty metrics; photo cropping, bulk import and a standalone media library; themes and a larger curated, licensed dataset.

