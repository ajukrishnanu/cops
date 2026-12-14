# COPS: Concurrent Order Processing System

Order processing with inventory reservation: many customers order at once, stock stays consistent.
Upskilling project in 3 parts:

1. **Architecture and infrastructure** ← *current*
2. Database design
3. End-to-end implementation

**Stack:** React (Vite, TypeScript) · NestJS (Node 22, TypeScript, TypeORM) · PostgreSQL 16 · Valkey/Redis · Docker
**AWS:** CloudFront + S3 · ALB · ECS Fargate · RDS · ElastiCache · Secrets Manager · ECR · CloudWatch
**Delivery:** Terraform (S3 remote state) · GitHub Actions with OIDC

## Quick start (local)
```bash
docker compose up --build
# http://localhost:8080        health card: API, PostgreSQL, Valkey
# http://localhost:8080/api/docs   Swagger
```

## Deploy to AWS
```bash
cd infra/bootstrap && terraform init && terraform apply && cd ../..   # once
./scripts/deploy.sh                                                  # build, push, terraform apply, upload site
./scripts/destroy.sh                                                 # stop paying between study sessions
```
Details: [deployment.md](deployment.md).

## Repository layout
| Path | What |
|---|---|
| `backend/` | NestJS API: `configs/` (env, server, DB, Winston), `services/` (logger, error filter, response envelope, validation, headers), `middlewares/`, `guards/`, `libs/` (migrations, seeds, migrate runner), `modules/` (core, database, redis, health, products), `type/`, `test/` (e2e). Layout explained in [learn/nestjs.md](learn/nestjs.md#project-layout-) |
| `frontend/` | React + TypeScript app (`src/api/` typed API client); Dockerfile + nginx used for local dev only |
| `docker-compose.yml` | local stack: web, api, migrate, postgres, valkey |
| `infra/bootstrap/` | Terraform: state bucket, ECR, GitHub OIDC role |
| `infra/app/` | Terraform: VPC, ALB, ECS, RDS, ElastiCache, CloudFront/S3, secrets, alarms |
| `scripts/` | `deploy.sh`, `destroy.sh` |
| `.github/workflows/` | `ci.yml` (build, test, Trivy, terraform validate), `deploy.yml` (OIDC deploy) |
| `docs/` | project documentation (below) |
| `docs/learn/` | personal study notes |

## Documentation
- [Architecture, service choices, cost](architecture.md) · [diagram page](architecture-diagram.html)
- [Infrastructure (Terraform) file by file](infrastructure.md)
- [Deployment, operations, rollback, teardown](deployment.md)
- [How Docker is used here](docker.md)
- [Verification and demo checklist](verification.md)
- [Study notes index](learn/README.md)
