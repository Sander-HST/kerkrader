# Kerkrader.nl

Kerkrader.nl is a Dutch daily church-location guessing game built with Nuxt. The frontend mock challenge has five rounds; players place a guess on a satellite map, reveal the answer, and earn up to 5,000 points total.

## Run locally

Requirements: Node.js 22.12 or newer and npm.

```powershell
npm ci
npm run dev
```

Open `http://localhost:3000`. To run the gameplay logic tests and production build:

```powershell
npm test
npm run build
```

## Game provider contract

The public provider types live in `app/game/models.ts`. `GameProvider` supplies:

- `getDailyChallenge(date)` for the challenge metadata and ordered church identifiers.
- `startOrResumeGame(challenge, existing)` for session creation/restoration.
- `getCurrentChurch(session)` for pre-guess information only.
- `submitGuess(session, coordinates)` to validate a guess and advance to reveal.
- `getRevealResult(session)` and `getGameResult(session)` for post-guess details and final scoring.
- `advanceToNextRound(session)` to continue or complete a challenge.

Provider operations return `ProviderResponse<T>` (either a value or a `Promise<T>`), so a future Nitro-backed provider can perform network requests without changing the contract. The UI consumes the provider through `app/composables/useDailyGame.ts`; the current default is `mockGameProvider` in `app/game/mockProvider.ts`. Keep answer coordinates, church names, and scoring authority server-side when adding the production provider. The current mock ships its full answer dataset to the browser and is not cheat-proof.

`app/game/geometry.ts` contains the Haversine distance and provisional exponential scoring curve. Scores are capped at 1,000 per round; the decay distance is a configurable constant there. Replace client scoring with the authoritative backend result for production.

Progress (including an unsubmitted marker) is stored in LocalStorage under a versioned key. It is validated when restored and discarded when invalid or from an earlier Amsterdam calendar date. The five mock churches are the same for everyone on a date; their order rotates deterministically by date. This small catalog repeats, so it is only suitable for a playable MVP.

## Map and image assets

The map uses the already-installed `@nuxtjs/leaflet` module and loads inside Vue's `<ClientOnly>` boundary. The default imagery URL is Esri World Imagery. Configure the tile URL at build time with `VITE_MAP_TILE_URL` and its matching Leaflet attribution with `VITE_MAP_TILE_ATTRIBUTION`. If the provider changes, update the attribution too.

The Esri public imagery endpoint is not a guarantee of free or unrestricted production use. Its imagery, service terms, attribution rules, rate limits, and availability may vary; review the current Esri and data-contributor terms before public production use. The default attribution is shown on the map.

`public/images/church-placeholder.svg` is an explicitly marked schematic, not a photograph of any featured church. Replace it with appropriately licensed, verified church photos before launch. The mock descriptions are intentionally brief; verify historical and architectural copy with reliable sources before production.

## Scope and limitations

- No accounts, backend API, Nitro routes, AWS resources, analytics, or leaderboards are included.
- The client mock is the only game provider in this MVP; its challenge catalog and scoring are not suitable as production authority.
- The official municipality link is a lighthearted external link, not an endorsement.
- The existing landing page remains the project-owned entry route. The playable flow and results are at `/raad` and `/resultaat`.
