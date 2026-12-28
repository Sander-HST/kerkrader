# Kerkrader.nl

**A daily geography game about finding Dutch churches.**

Kerkrader.nl turns church architecture and geography into a five-round guessing game. Read a clue, study the church image, and place a pin on a historical map of the Netherlands. Each reveal shows the real location, your distance from it, and points earned. Finish the challenge and share your score without spoiling the answers.

> **Project status:** Local gameplay uses Nitro and DynamoDB Local for authoritative sessions and scoring. Church images are placeholders and the five-record dataset repeats. Production infrastructure includes a sessions table in Terraform but has not been deployed or verified.

## The experience

- **A new daily challenge:** five churches in an order determined by the Amsterdam calendar date.
- **Explore and guess:** navigate the historical map, place a marker, and adjust it before submitting. Coordinates can also be entered manually.
- **Learn from the reveal:** see the church, the correct location, your distance, and a distance-based score of up to 1,000 points per round.
- **Pick up where you left off:** server-side progress and a locally saved unsubmitted marker are restored for the current challenge.
- **Share without spoilers:** results can be shared or copied without revealing the church names or locations.

The interface is in Dutch and designed for desktop and mobile, with a warm, understated church-inspired visual style.

## Engineering highlights

- **Typed game boundary:** an asynchronous API-backed `GameProvider` separates Vue presentation from server game operations.
- **Interactive map:** MapLibre renders the national PMTiles archive inside a client-only boundary, keeping the Nuxt application compatible with prerendering.
- **Full-stack foundation:** Nuxt 4, Vue 3, TypeScript, and Nitro sit alongside a DynamoDB repository and local database integration tests.
- **Serverless infrastructure:** Terraform defines a private S3 and CloudFront frontend, plus API Gateway, a Nitro Lambda, and on-demand DynamoDB. GitHub Actions uses AWS OIDC for manual, versioned releases; see [Deployment](docs/DEPLOYMENT.md).

The local seed data is not bundled into the browser; answers and scores come from the server. See [Architecture](docs/ARCHITECTURE.md) for production limitations.

## Run locally

Requires Node.js 26.14.0 and npm 12.2.3, pinned in `package.json`; see [Development](docs/DEVELOPMENT.md) for toolchain setup:

```powershell
npm ci
docker compose up -d
npm run db:init
npm run db:seed
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Local commands load the checked-in local defaults; optionally copy `.env.example` to `.env` to override them. Docker is required for DynamoDB Local and MinIO; no AWS account is required. The protected admin portal requires separate local Google OAuth configuration; see [Development](docs/DEVELOPMENT.md) for setup, licensing responsibilities, validation, and the production infrastructure handover.

## Explore the repository

| Area | What it contains |
| --- | --- |
| [app/](app/README.md) | Pages, components, and the API game provider |
| [server/](server/README.md) | Nitro gameplay API and DynamoDB access |
| [infra/](infra/README.md) | Terraform definitions for the AWS deployment |
| [docs/](docs/ARCHITECTURE.md) | Product, architecture, development, and roadmap documentation |
| [tests/](tests/) | Game logic and DynamoDB Local tests |

For the product scope, see [Product](docs/PRODUCT.md); for current milestones, see [Roadmap](docs/ROADMAP.md). Contributors and coding agents can start with [AGENTS.md](AGENTS.md).
