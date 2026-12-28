# Product

## Product concept

Kerkrader.nl is a Dutch-language church-geography guessing game. Each day, players work through a challenge of church locations: inspect a church photograph, read contextual clues, place a geographical guess on Kerkrader's historical Netherlands map, then reveal the church and see how far away the guess was. Distance determines the round score; the completed challenge shows a total and a spoiler-free share summary.

The visual identity should feel warm and subtly church-themed rather than solemn: paper and stone neutrals, moss and brick accents, church silhouettes, and editorial typography. The experience should work on desktop and mobile, be keyboard-usable where practical, and present clear labels, status, and non-map ways to place a guess. Accessibility is a product requirement, not a claim that the current UI has passed a formal conformance audit.

## MVP scope

- One shared daily challenge, dated using the Europe/Amsterdam calendar day.
- A short sequence of church photographs and contextual clues.
- The historical national map for placing and revising a location guess; reveal the correct place after submission.
- A distance and score for each round, followed by a total challenge result.
- Reveal feedback uses the server-reported distance for presentation only: under 1 km, under 25 km, under 100 km, and 100 km or more. It does not change scoring.
- Progress restoration during the current local day and a spoiler-free result-sharing option.
- Dutch player-facing copy, responsive presentation, and accessible feedback/controls.

The local game currently has five rounds. Administrators can draft and publish a fixed five-church selection for an Amsterdam date or generate drafts for review. A missing current-day publication is generated and frozen before play. The five seed records are local test data and may use schematic placeholder images only in explicit local mode; they are not the final curated dataset.

## Non-goals and boundaries

The current MVP baseline has no public user accounts, analytics, or public leaderboards. Do not add these as incidental gameplay work. Admin catalog management is an internal tool with server-side authorization; it is not a public account or content-submission feature. An archive of past daily challenges, social/multiplayer features, and additional game modes are not established product requirements; treat them as out of scope until explicitly decided.

The public municipality link on the landing page is a lighthearted external link, not an endorsement.

## Implementation status

**Present:** Dutch landing/game/result pages; a five-round local API-backed game; clue, map, reveal, distance/score and results-sharing flows; server-side progress restoration and local draft markers; Esri World Imagery as the current default map tile layer; a protected admin church catalog with draft/available/archived states and sanitized, attributed photo management; an authenticated date calendar for drafting, previewing, and publishing immutable five-round snapshots. A separate scoped research integration API supports authorized local clients with bounded catalog reads and draft-only writes; it is not a public submission API or a general admin proxy.

**Not production-ready:** the catalog and transitional fallback repeat; seed records use placeholder art; published-challenge usage is schedule metadata, not player analytics; production DynamoDB table provisioning, protected runtime secrets, IAM integration and deployment remain unverified. See [Architecture](ARCHITECTURE.md) and [Roadmap](ROADMAP.md) for the separation between current code and target behavior.

Administrators are responsible for confirming permission, license terms, creator credit, attribution, and accessible descriptions for each photo; recording metadata is not proof of a license.

## Open product decisions

- Final church dataset size, inclusion/curation criteria, factual review, and geographic coverage.
- Photo sourcing, licensing, attribution, and image descriptions.
- Production map archive publication, glyph hosting, attribution and ODbL notice review.
- Final distance-to-score curve and whether the current exponential curve should be retained.
- Production session persistence and whether completed challenges remain available after the day rolls over.

