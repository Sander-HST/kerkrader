# Kerkrader.nl

A Dutch daily geography game: locate five churches on a map, reveal the correct location and compare distance-based scores.

Built with Nuxt 4, Vue, TypeScript, Nitro, MapLibre/PMTiles and DynamoDB. AWS infrastructure is managed with Terraform.

## Development

Use the Node.js and npm versions pinned in `package.json` and Docker.

```sh
npm ci
docker compose up -d
npm run db:init
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000). See [development](docs/DEVELOPMENT.md) for local services, admin OAuth and validation.

## Documentation

- [Product](docs/PRODUCT.md) and [roadmap](docs/ROADMAP.md)
- [Architecture](docs/ARCHITECTURE.md) and [ADRs](docs/adr/README.md)
- [Deployment](docs/DEPLOYMENT.md), [cartography](docs/CARTOGRAPHY.md) and [MCP](docs/MCP_LOCAL_POC.md)
- [Contributing and agent instructions](AGENTS.md)

Player-facing copy is Dutch; server-side answers and scoring remain authoritative.
