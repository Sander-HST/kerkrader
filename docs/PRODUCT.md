# Product

## Product concept

Kerkrader.nl is a Dutch-language church-geography guessing game. Each day, players work through a challenge of church locations: inspect a church photograph, read contextual clues, place a geographical guess on an interactive satellite map, then reveal the church and see how far away the guess was. Distance determines the round score; the completed challenge shows a total and a spoiler-free share summary.

The visual identity should feel warm and subtly church-themed rather than solemn: paper and stone neutrals, moss and brick accents, church silhouettes, and editorial typography. The experience should work on desktop and mobile, be keyboard-usable where practical, and present clear labels, status, and non-map ways to place a guess. Accessibility is a product requirement, not a claim that the current UI has passed a formal conformance audit.

## MVP scope

- One shared daily challenge, dated using the Europe/Amsterdam calendar day.
- A short sequence of church photographs and contextual clues.
- A satellite map for placing and revising a location guess; reveal the correct place after submission.
- A distance and score for each round, followed by a total challenge result.
- Progress restoration during the current local day and a spoiler-free result-sharing option.
- Dutch player-facing copy, responsive presentation, and accessible feedback/controls.

The local game currently has five rounds. Its five seed records are reused in a deterministic daily rotation, and images fall back to schematic placeholders rather than church photographs. Treat these records as local test data, not the final curated dataset.

## Non-goals and boundaries

The current MVP baseline has no user accounts, analytics, or public leaderboards. Do not add these as incidental gameplay work. An archive of past daily challenges, social/multiplayer features, content-management tools, and additional game modes are not established product requirements; treat them as out of scope until explicitly decided.

The public municipality link on the landing page is a lighthearted external link, not an endorsement.

## Implementation status

**Present:** Dutch landing/game/result pages; a five-round local API-backed game; clue, map, reveal, distance/score and results-sharing flows; server-side progress restoration and local draft markers; Esri World Imagery as the current default map tile layer.

**Not production-ready:** the catalog repeats; placeholder SVGs are not church photos; production session infrastructure and deployment remain outstanding. See [Architecture](ARCHITECTURE.md) and [Roadmap](ROADMAP.md) for the separation between current code and target behavior.

## Open product decisions

- Final church dataset size, inclusion/curation criteria, factual review, and geographic coverage.
- Photo sourcing, licensing, attribution, and image descriptions.
- Whether Esri imagery is acceptable for public production use, given its current service terms, attribution, availability, and rate limits.
- Final distance-to-score curve and whether the current exponential curve should be retained.
- Production session persistence and whether completed challenges remain available after the day rolls over.

