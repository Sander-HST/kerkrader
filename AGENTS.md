# Agent guide

## Project

Kerkrader.nl is a Dutch-language daily church-geography guessing game. Players use a clue and church image to guess a location on Kerkrader's historical Netherlands map, reveal the answer, and compare distance-based points. Local gameplay uses seeded data and the Nitro API; see [Product](docs/PRODUCT.md) for scope and status.

## Stack and structure

- Nuxt 4, Vue 3, TypeScript, Nitro; Tailwind CSS 4 and Nuxt UI are installed. Existing styling also uses SCSS and CSS tokens.
- Frontend and game domain: `app/` (pages, components, composables, game types/provider).
- API and persistence: `server/` (Nitro handlers, repository, DynamoDB client).
- AWS infrastructure: `infra/` (Terraform).
- Tests and tooling: `tests/`, `scripts/`, `.github/workflows/`.
- Public static assets: `public/`.

Read [Architecture](docs/ARCHITECTURE.md) for boundaries and implementation status, [Development](docs/DEVELOPMENT.md) for setup and commands, and [Roadmap](docs/ROADMAP.md) for verified milestones.

## Choose what to read

- Product behavior, player experience, and unresolved product decisions: [docs/PRODUCT.md](docs/PRODUCT.md).
- Frontend/gameplay UI: [app/AGENTS.md](app/AGENTS.md).
- API, validation, and persistence: [server/AGENTS.md](server/AGENTS.md).
- Terraform or AWS deployment: [infra/AGENTS.md](infra/AGENTS.md).
- New agent work: [task template](docs/templates/agent-task.md) and [ADR index](docs/adr/README.md).

## Development and validation

Use the exact Node.js and npm versions in `package.json` (`engines`): Node.js 26.14.0 and npm 12.2.3. CI and the Copilot setup use the same Node pin and verify both versions. See [Development](docs/DEVELOPMENT.md) for setup and DynamoDB Local.

```powershell
npm ci
npm run dev
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` includes integration tests and needs DynamoDB Local and MinIO running. Use `npm run test:game` for game-logic tests without Docker. Deployment builds and safe Terraform validation are documented in [Development](docs/DEVELOPMENT.md).

Run `npm run check:toolchain` before dependency work; use `npm ci` for clean installs. Never regenerate an unchanged lockfile. For intentional dependency changes, use the pinned toolchain, review the lockfile diff, and verify a clean `npm ci` leaves it unchanged. Parallel agents must coordinate dependency changes: reconcile stale branches with current main and preserve both sets of intended manifest changes, rather than accepting a stale conflicting lockfile. Follow the [dependency update and reconciliation procedure](docs/DEVELOPMENT.md#dependency-updates-and-branch-reconciliation).

## Boundaries and conventions

- Keep presentation in Vue components and gameplay transitions behind the typed `GameProvider`; share existing contracts in `app/game/models.ts` and coordinate changes with backend owners.
- Keep answer validation and scoring server-authoritative; seed data must never be bundled into the browser.
- Keep server-only data and AWS access in `server/`; use runtime configuration rather than hard-coded environment-specific values.
- Store church media references as relative object keys under `media/churches/{opaque-id}/`; resolve them from the configured public media base URL. Never put church names, coordinates, or challenge answers in object keys or media metadata.
- Keep player-facing copy in Dutch and technical documentation in English. Follow existing formatting, types, localized copy, responsive layout, and accessible interaction patterns.
- Do not add dependencies, restructure directories, or change shared config without a concrete need. Keep documentation consistent with checked-in code; label target architecture and unverified claims.

## Security and infrastructure

- Validate all untrusted request data on the server. Never trust client-supplied church IDs, answers, scores, or session state as authoritative.
- Never commit credentials, secrets, real player data, or sensitive configuration. `.env.example` and `infra/terraform.tfvars.example` are templates; do not put real values in tracked files.
- Use least-privilege AWS permissions. Do not provision, modify, or destroy live resources, deploy, or publish without explicit authorization.
- Keep church photographs in the dedicated private media bucket, separate from frontend deployment assets. CloudFront OAC is the production read path; frontend deployment must not write or delete media objects. Grant Lambda S3 access only for a concrete backend operation.
- Do not expose answer coordinates or unrevealed church identities through public API responses.

## Parallel work

- Inspect `git status` and the target files before editing. Stay within the assigned scope; never discard another contributor's changes.
- Prefer separate branches or Git worktrees. Coordinate shared contracts before changing them and report likely merge conflicts.
- Ownership: frontend/gameplay in `app/`; API/persistence in `server/`; cloud resources/deployment in `infra/` and deployment workflow; coordinate shared game contracts between `app/game/models.ts` and dependent API code; repository-wide guidance in `AGENTS.md` and `docs/`.
- Changes to `package.json`, lockfiles, Nuxt/TypeScript configuration, workflows, and shared contracts need explicit coordination. Preserve compatibility where practical.
- Do not merge, push, deploy, or introduce an agent orchestration framework without authorization.

## Definition of done and handover

- Implement only the agreed scope and preserve existing behavior unless a change is required.
- Run the smallest relevant validation commands and report exact commands/results. Never imply an unrun test, build, or deployment passed.
- Before completion, report: (1) summary, (2) created/modified files, (3) decisions/deviations, (4) validation commands, (5) validation results, (6) limitations, (7) integration/conflict risks, and (8) remaining work. Separate verified facts from assumptions. See the [task template](docs/templates/agent-task.md).

## Working on issues

- Read the issue, native GitHub dependencies, relevant project instructions and current target branch. Wait for required changes and explicit qualification decisions; a closed issue or label alone is not proof of readiness. Use a focused branch, avoid overlapping work and coordinate shared contracts.
- Implement the smallest complete change. Add focused tests and update only affected documentation or ADRs. Escalate consequential ambiguities, missing evidence, scope changes and new costs; report blockers rather than bypassing checks.
- Open a PR with scope, linked issue, actual validation results, limitations and risks. An independent reviewer evaluates the current revision; address valid feedback and revalidate. Do not approve your own work or dismiss unresolved findings without evidence. If two repair attempts fail, report the blocker.
- Use native GitHub relationships for explicit dependencies. Tracking issues are not implementation tasks. Propose follow-up issues when needed; create them only within authorized scope. Do not independently assign new tasks or close duplicates.
- Existing labels remain useful: `agent:backlog` (queued), `agent:ready` (maintainer-approved), `agent:blocked`, `agent:needs-human`, `agent:tracking`; `risk:a0` (low), `risk:a1` (conditional), `risk:a2` (human decision). Do not self-authorize readiness or downgrade risk.
- Follow existing GitHub review and branch protections. Agents must not merge, change repository/security settings, credentials or billing, or deploy without explicit maintainer authorization. Security, authentication, IAM, protected workflows, architecture, destructive migrations and production changes require explicit decisions. Native automation is configured by the maintainer, not by these instructions.
