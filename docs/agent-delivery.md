# Agent delivery conventions

The common issue/PR convention applies alongside this repository's AGENTS.md and project-specific documents. It is not a dispatcher, merge gate or setting. No automatic assignment or merging is enabled.

## Issue labels

| Label | Meaning |
| --- | --- |
| `agent:backlog` | Unassigned work; not approval to execute. |
| `agent:ready` | Reserved for maintainer-approved readiness; do not apply or consume for autonomous dispatch in phase 1–2. |
| `agent:blocked` | Known unresolved prerequisite or evidence gate. |
| `agent:needs-human` | Maintainer decision or manual intervention required. |
| `agent:tracking` | Umbrella/tracking issue, not an implementation task. |
| `risk:a0` | Proposed low-risk, scoped documentation, isolated tests or small reversible changes. |
| `risk:a1` | Proposed conditional feature or contract work; requires independent evidence. |
| `risk:a2` | Human decision or approval required, e.g. security, authentication, deployment, cost, architecture, infrastructure or policy. |

Keep existing product/bug labels; these labels supplement them. Tracking and decision flags may coexist with a blocker. Do not apply ready to blocked or tracking tasks. Risk is assessed by the maintainer; missing risk is not permission. All categories still require the existing human merge approval. Labels are informational until a later expressly approved policy is implemented.

## Issue lifecycle

1. Backlog: use the agent task form to describe objective, bounded scope, exclusions, dependencies and testable acceptance criteria.
2. Readiness: link native dependencies using Relationships → Mark as blocked by; distinguish implementation prerequisites from parallel contract coordination and deployment/qualification-only requirements. Verify closure reason, merged changes and necessary human GO.
3. Assigned: work on one task per owner, avoid overlapping branches and existing PRs; no implicit authorization from closure or labels.
4. Review: record actual check results; review the latest commit independently. Keep blocked or partially completed results explicit; do not suppress a failing/unavailable check.
5. Done: after maintainer-approved merge and acceptance evidence, close the linked issue as appropriate; leave follow-ups queued for human assignment until later phases are approved.

The one-off migration inventory at [agent-backlog-migration.json](../.github/agent-backlog-migration.json) records the explicitly mapped relations and notes from the initial audit. The [manual helper](../.github/sync-agent-metadata.py) can reconcile missing labels and native dependency links using an already-authorized GitHub CLI session. It defaults to read-only dry-run; applying is a deliberate command and does not change issue states, assignees, security settings, branches, workflows or auto-merge. It does not run from CI. Review the inventory against current issues before applying. After migration, GitHub issue relationships are the live source of truth; do not automatically rerun a historical inventory after issue scope changes.

```sh
python .github/sync-agent-metadata.py
python .github/sync-agent-metadata.py --apply
```

The optional maintenance helper uses only Python's standard library and an authenticated `gh` CLI, not an additional production/runtime dependency. Existing labels are kept; standard labels' color/description are reconciled on explicit apply.
