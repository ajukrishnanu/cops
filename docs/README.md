# COPS: Concurrent Order Processing System

Order processing with inventory reservation: many customers order at once, stock stays consistent.
Upskilling project in 3 parts:

1. **Architecture and infrastructure** ← *current*
2. Database design
3. End-to-end implementation

**Stack:** React (Vite, TypeScript) · NestJS (Node 22, TypeScript, TypeORM) · PostgreSQL 16 · Valkey/Redis · Docker
**AWS:** CloudFront + S3 · ALB · ECS Fargate · RDS · ElastiCache · Secrets Manager · ECR · CloudWatch
**Delivery:** built by hand in the AWS Console ([step-by-step guide](aws-console-setup.md)) · GitHub Actions CI

## Quick start (local)
```bash
docker compose up --build
# http://localhost:8080        health card: API, PostgreSQL, Valkey
# http://localhost:8080/api/docs   Swagger
```

## Deploy to AWS
1. Build the stack once in the Console: [aws-console-setup.md](aws-console-setup.md).
2. Ship new versions, roll back, pause or tear down: [deployment.md](deployment.md).

## Repository layout
| Path | What |
|---|---|
| `backend/` | NestJS API: `configs/` (env, server, DB, Winston), `services/` (logger, error filter, response envelope, validation, headers), `middlewares/`, `guards/`, `libs/` (migrations, seeds, migrate runner), `modules/` (core, database, redis, health, products), `type/`, `test/` (e2e). Layout explained in [learn/nestjs.md](learn/nestjs.md#project-layout-) |
| `frontend/` | React + TypeScript app (`src/api/` typed API client); Dockerfile + nginx used for local dev only |
| `docker-compose.yml` | local stack: web, products, products-migrate, postgres, valkey |
| `.github/workflows/` | `ci.yml` (lint, build, unit + e2e tests, frontend typecheck, image build + Trivy scan) |
| `docs/` | project documentation (below) |
| `docs/learn/` | personal study notes |

## Documentation
- [Architecture, service choices, cost](architecture.md) · [diagram page](architecture-diagram.html)
- [ER, use case and sequence diagrams](diagrams.md)
- [AWS Console setup, step by step](aws-console-setup.md)
- [Deployment, operations, rollback, teardown](deployment.md)
- [How Docker is used here](docker.md)
- [Verification and demo checklist](verification.md)
- [Study notes index](learn/README.md)
