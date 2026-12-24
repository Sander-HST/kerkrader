# ADR-005: Satellite imagery for the MVP

- **Status:** Accepted for current MVP implementation; production provider approval remains open

## Context

`app/components/GameMap.vue` displays Esri World Imagery by default and allows the tile URL and attribution to be overridden at build time.

## Decision

Use a satellite imagery layer for map-based guesses in the current MVP implementation, with provider-specific attribution displayed on the map.

## Alternatives considered

- A non-satellite basemap is not configured in the current implementation.

## Consequences

- Map provider terms, attribution, availability, and rate limits must be reviewed before public production use.
- Configuring a replacement tile URL requires updating its matching attribution.
