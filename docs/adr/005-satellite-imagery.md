# ADR-005: MapLibre and PMTiles for gameplay

- **Status:** Accepted; replaces the initial MVP satellite-map decision

## Context

The game uses the national historical PMTiles archive and the existing MapLibre atlas style. Gameplay needs one renderer across guessing and reveal, and must remain usable when map resources fail.

## Decision

Use MapLibre and the compatible active PMTiles archive as the only gameplay map. Local development uses a configured range-enabled archive URL; production resolves the compatible active manifest. Keep archive and glyph endpoints configurable. On archive, manifest, network, or renderer errors, show a Dutch retry message and retain the accessible coordinate-entry path; do not fall back to another map provider.

The admin church-location editor continues to use its existing Leaflet map. Its Leaflet dependency and provider configuration are independent of gameplay.

## Consequences

- Gameplay map-provider selection is not a runtime feature flag.
- OSM attribution and ODbL notice requirements apply to the historical archive; publication and legal review remain separate operational requirements.
- Optional text labels depend on configured self-hosted glyph ranges. Missing glyphs do not disable the base map or non-text hint layers.
