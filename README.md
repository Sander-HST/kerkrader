# Kerkrader.nl

**A daily geography game about finding Dutch churches.**

Kerkrader.nl turns church architecture and geography into a five-round guessing game. Read a clue, study the church image, and place a pin on a satellite map. Each reveal shows the real location, your distance from it, and points earned. Finish the challenge and share your score without spoiling the answers.

> **Project status:** The frontend is playable with a browser-side mock provider. Church images are placeholders, the small dataset repeats, and server-authoritative gameplay is not implemented yet. AWS infrastructure and deployment workflows are configured, but a live deployment has not been verified.

## The experience

- **A new daily challenge:** five churches in an order determined by the Amsterdam calendar date.
- **Explore and guess:** navigate satellite imagery, place a marker, and adjust it before submitting. Coordinates can also be entered manually.
- **Learn from the reveal:** see the church, the correct location, your distance, and a distance-based score of up to 1,000 points per round.
- **Pick up where you left off:** local progress and an unsubmitted marker are restored for the current challenge.
- **Share without spoilers:** results can be shared or copied without revealing the church names or locations.

The interface is in Dutch and designed for desktop and mobile, with a warm, understated church-inspired visual style.

## Engineering highlights

- **Typed game boundary:** a `GameProvider` separates Vue presentation from game operations and supports a future asynchronous API-backed implementation.
- **Interactive map:** Leaflet displays configurable satellite imagery inside a client-only boundary, keeping the Nuxt application compatible with prerendering.
- **Full-stack foundation:** Nuxt 4, Vue 3, TypeScript, and Nitro sit alongside a DynamoDB repository and local database integration tests.
- **Serverless infrastructure:** Terraform defines a private S3 and CloudFront frontend, plus API Gateway, a Nitro Lambda, and on-demand DynamoDB. GitHub Actions uses AWS OIDC for the configured deployment workflow.

The current mock includes answer data and score calculation in the browser, so it is a demo rather than a cheat-resistant production implementation. See [Architecture](docs/ARCHITECTURE.md) for what is implemented and what remains planned.

## Run locally

Requires Node.js 22.22.3+ within Node 22, 24.15.0+ within Node 24, or Node 26+, and npm:

```powershell
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Docker and DynamoDB Local are optional for the mock game and required for the database integration test. See [Development](docs/DEVELOPMENT.md) for setup and validation commands.

## Explore the repository

| Area | What it contains |
| --- | --- |
| [app/](app/README.md) | Pages, components, game logic, and the mock provider |
| [server/](server/README.md) | Nitro API scaffolding and DynamoDB access |
| [infra/](infra/README.md) | Terraform definitions for the AWS deployment |
| [docs/](docs/ARCHITECTURE.md) | Product, architecture, development, and roadmap documentation |
| [tests/](tests/) | Game logic and DynamoDB Local tests |

For the product scope, see [Product](docs/PRODUCT.md); for current milestones, see [Roadmap](docs/ROADMAP.md). Contributors and coding agents can start with [AGENTS.md](AGENTS.md).
