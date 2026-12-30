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

## Shared agent delivery protocol (phase 1–2)

This protocol standardizes the four repositories without enabling automation. Existing repository-specific requirements, scoped instructions, ADRs, explicit qualification gates and approved release targets remain authoritative. Where requirements conflict, do not relax the stricter boundary.

### Readiness and scope

- Before starting, read the current issue, its linked decisions, relevant scoped instructions, and current target branch. Record the issue number, approved scope, allowed files, exclusions, validation commands, and one accountable task owner. Work from the latest approved base; check existing branches and PRs to avoid duplicate work.
- Use GitHub native "blocked by" relationships for explicit issue dependencies and keep rationale and conditional gates in issue text. Verify required PRs are merged, acceptance evidence exists, and explicit GO decisions are recorded; a closed issue or a label alone does not establish readiness. Unknown or ambiguous dependencies block the affected work. Contract-only parallelism explicitly allowed by the issue remains allowed.
- Tracking/umbrella issues are not implementation assignments. Do not retry a superseded all-in-one task. If work is too large, propose or, when authorized within the existing task scope, create small follow-up issues with clear prerequisites and acceptance criteria; preserve the parent contract. Never autonomously assign follow-ups, close duplicate issues, or start a new task merely because an issue closes.
- Decide reversible implementation details yourself within an approved contract. Prefer the smallest complete change, reuse existing patterns, fix relevant failures and document assumptions. Escalate only consequential ambiguities, missing evidence, external blockers, or changes outside approved scope; ask a concrete question and report what can safely be completed. Never fabricate success, bypass security controls or weaken acceptance criteria to unblock progress.

### Review and handover

- Deliver a focused PR linked to an issue (or explicit maintainer instruction for governance work). Use the repository's existing review, CI and release process. Include the commit under review, scope, changed files, validation commands and actual results, unrun checks, limitations, security/data implications and remaining work.
- An independent reviewer should evaluate the latest revision against the actual acceptance criteria and applicable tests. The implementation agent must not approve its own work or dismiss unresolved review findings without evidence. If new commits are pushed, revalidate the changed revision. Resolve legitimate feedback within scope; after two unsuccessful repair rounds, stop and explain the blocker rather than repeatedly retrying. This is guidance, not an enabled automated loop.
- The shared labels and proposed risk classifications are defined in [agent delivery conventions](docs/agent-delivery.md). Tags are advisory and do not authorize assigning agents, merging, deploying or changing settings. Never downgrade your own risk or mark a task ready without maintainer authorization.
- Phase 1–2 does **not** enable autonomous agent assignment, auto-approval, auto-merge or any deployment. Existing human merge approval remains required; security, authentication/authorization, IAM, secrets, protected workflow/policy changes, new costs, architecture decisions, destructive migrations and production changes require explicit maintainer decisions. No authority to change branch protection, credentials or billing is granted.
