# COPS architecture (Part 1, production-shaped)

COPS (Concurrent Order Processing System with Inventory Reservation) lets many customers order at the same
time while stock stays consistent. Part 1 covers the platform: what runs where, how the pieces talk, why
each service was chosen, and how it's deployed. Business logic comes in Parts 2 and 3.

Diagram page: [architecture-diagram.html](architecture-diagram.html)

## 1. Deployed architecture

```mermaid
flowchart LR
  user([Browser]) -- "HTTPS" --> cf[CloudFront<br/>CDN + TLS]
  cf -- "/* (OAC signed)" --> s3[(S3 private bucket<br/>React build)]
  cf -- "/api/* + secret header" --> alb

  subgraph vpc[VPC 10.20.0.0/16 · 2 Availability Zones]
    subgraph pub[Public subnets]
      alb[ALB<br/>SG: CloudFront IPs only]
      subgraph ecs[ECS Fargate service · 1-3 tasks · autoscaling]
        mig[migrate<br/>init container]
        api[api · NestJS :3000]
        mig -- "SUCCESS" --> api
      end
      alb -- ":3000" --> api
    end
    subgraph data[Data subnets · no internet route]
      rds[(RDS PostgreSQL 16<br/>encrypted, force TLS)]
      vk[(ElastiCache Valkey 8<br/>TLS + AUTH)]
    end
    api -- "5432 TLS (cops_app)" --> rds
    mig -- "5432 TLS (cops_admin)" --> rds
    api -- "6379 TLS" --> vk
  end

  sm[[Secrets Manager<br/>RDS master pw: auto-rotated<br/>app DB pw, cache token]] -. "injected at task start" .-> ecs
  ecr[(ECR · immutable tags)] -. "pull image" .-> ecs
  ecs -. "JSON logs" .-> cw[[CloudWatch Logs + alarms → SNS email]]
  gh([GitHub Actions]) -- "OIDC role → build, push, terraform apply" --> ecr
```

### Request flow
1. The browser opens `https://dxxxx.cloudfront.net`. CloudFront serves the React files from a **private**
   S3 bucket (Origin Access Control) and caches them at edge locations near the user.
2. React calls `/api/...` on the same origin. CloudFront forwards `/api/*` uncached to the **ALB** and adds
   a secret `X-Origin-Verify` header.
3. The ALB accepts traffic only from CloudFront's IP ranges **and** only with that header, then
   load-balances across healthy **Fargate** tasks in two AZs.
4. The NestJS API talks to **RDS PostgreSQL** (TLS, verified with the RDS CA bundle) as the least-privilege
   `cops_app` user, and to **ElastiCache Valkey** over TLS with an AUTH token.
5. Credentials never appear in code, images, the task definition or Terraform output. ECS injects them from
   **Secrets Manager** when a task starts.

### Deploy flow
```
git push main → CI (build, unit tests, Trivy image scan, terraform validate)
             → Deploy (GitHub OIDC → AWS role, no stored keys)
                 1. docker build → ECR :<git-sha>  (immutable tag)
                 2. terraform apply -var api_image_tag=<sha>
                      → new task definition → ECS rolling deploy:
                        new task: migrate container (advisory lock, migrations, ensure cops_app role)
                                  → api container → ALB health checks pass → old task drained
                        failure → circuit breaker rolls back to the previous task definition
                 3. React build → S3 → CloudFront invalidation of index.html
```

## 2. Network and security layers
| From → To | Port | Allowed by |
|---|---|---|
| Internet → CloudFront | 443 (80 redirects) | public |
| CloudFront → ALB | 80 | ALB SG: AWS prefix list `cloudfront.origin-facing` + listener rule on secret header (else 403) |
| ALB → API tasks | 3000 | API SG: source = ALB SG |
| API tasks → RDS | 5432 | DB SG: source = API SG; `rds.force_ssl=1` |
| API tasks → Valkey | 6379 | cache SG: source = API SG; TLS + AUTH |
| Internet → RDS / Valkey | none | data subnets have no internet route; not publicly accessible |
| Internet → ALB directly | none | SG blocks non-CloudFront IPs; header rule returns 403 |
| Internet → tasks directly | none | API SG only admits the ALB |

Other controls: containers run as non-root with a **read-only root filesystem**; images are scanned on push
(ECR) and in CI (Trivy); IAM roles are split into an **execution role** (pull image, read secrets, write
logs) and a **task role** (what the app may call; only ECS Exec today); the VPC default SG is stripped;
everything is encrypted at rest (RDS, Valkey, S3, ECR, Secrets Manager).

## 3. Technology choices

| Layer | Choice | Why | Alternatives considered |
|---|---|---|---|
| Frontend | **React + Vite + TypeScript** | Standard SPA stack; Vite builds fast static files; types shared in shape with the API catch mistakes at build time | Next.js (needs a server for SSR; no SEO need here), Angular |
| Frontend hosting | **S3 + CloudFront** | Static files at the edge, ~free at low traffic, HTTPS included, no servers | nginx on EC2/ECS (used locally only), Amplify Hosting |
| Backend | **NestJS (Node 22, TypeScript)** | Modules, dependency injection, validation pipes, Swagger, Terminus health checks: structure for a team. Versioned `/api/v1`, one response/error envelope, Winston JSON logs with request ids | Express (too unstructured at scale), Spring Boot (strong choice; team stack is JS/TS) |
| ORM / migrations | **TypeORM** | First-class in Nest; supports transactions and pessimistic locks (`FOR UPDATE`) needed in Part 3; versioned migrations | Prisma (no native row locks), Drizzle, Knex |
| Compute | **ECS Fargate** | Containers without servers; rolling deploys, rollback, autoscaling, IAM per task | EC2 + Compose (archived first version), EKS ($73/mo control plane, more complexity than needed), App Runner, Lambda (long DB transactions and pools fit containers better) |
| Load balancer | **ALB** | Layer-7 routing, health checks, spreads across AZs, integrates with ECS | NLB (layer 4, no HTTP routing) |
| Database | **RDS PostgreSQL 16** | ACID transactions, row locks, constraints: what prevents overselling. Managed backups, patching, encryption, auto-rotated master password | Aurora PostgreSQL (better HA, higher minimum cost), DynamoDB (weak fit for multi-row consistent stock updates) |
| Cache / locks / queue | **ElastiCache Valkey 8** | Redis-compatible, ~20% cheaper than Redis OSS on AWS, TLS + AUTH, TTL keys for reservation expiry | Redis OSS engine, SQS (will add for durable order queues) |
| Secrets | **Secrets Manager** | Native ECS injection, rotation (RDS master), audit via CloudTrail | SSM Parameter Store (cheaper, no rotation; used in the archived version) |
| Images | **ECR** (immutable tags) | IAM auth, scan on push, lifecycle cleanup | Docker Hub, GHCR |
| IaC | **Terraform** (S3 state with native locking) | Reproducible, reviewable, `destroy` between study sessions; most in-demand IaC skill | AWS CDK (TypeScript), CloudFormation, Pulumi |
| CI/CD | **GitHub Actions + OIDC** | No long-lived AWS keys; CI gates the deploy | CodePipeline/CodeBuild, Jenkins |
| Observability | **CloudWatch** Logs (JSON) + alarms + SNS, AWS Budgets | Built in; Logs Insights can query JSON fields | Datadog, Grafana stack, OpenTelemetry + X-Ray (next step) |

## 4. Production-shaped vs full production
What's built, and what a real production launch would add (each is a variable or a small change):

| Area | Built (production-shaped) | Full production |
|---|---|---|
| App subnets | public subnets with public IPs, SG-locked (saves the ~$32/mo NAT gateway) | private subnets + NAT gateway or VPC endpoints |
| Availability | 1 task min (autoscale to 3), single-AZ RDS and Valkey | `api_min_count = 2`, `db_multi_az = true`, Valkey replica + failover |
| Edge | CloudFront default domain, ALB on HTTP behind it | custom domain (Route 53), ACM certs on CloudFront **and** ALB (end-to-end TLS), AWS WAF |
| Data safety | 1-day backups, no final snapshot, deletion protection off | 7-35 day PITR, final snapshot, deletion protection, cross-region backup copies |
| CI permissions | deploy role = AdministratorAccess, restricted to `main` of one repo | scoped deploy policy, separate read-only plan role for PRs, manual approval environment |
| Environments | one (`study`) | dev / staging / prod, ideally separate AWS accounts |
| Observability | logs + 5 alarms | dashboards, tracing (OpenTelemetry/X-Ray), Container Insights, on-call paging |

## 5. Scalability path
1. The API is **stateless** (config from env, state in Postgres/Valkey), so ECS can add tasks freely.
   Autoscaling already targets 60% CPU, 1-3 tasks.
2. Correctness under concurrency lives in **Postgres** (transactions, `SELECT … FOR UPDATE`, `CHECK (stock >= 0)`),
   so more tasks can't oversell. Designed in Parts 2 and 3.
3. Connections: pool of 5 per task. Beyond ~10 tasks add **RDS Proxy**.
4. Reads: cache hot product data in Valkey, then add read replicas.
5. Spikes (flash sales): put orders on **SQS FIFO** (grouped by product), processed by a worker service.

## 6. Cost (ap-south-1, approximate)
| Item | Per month if left running |
|---|---|
| ALB (+ ~1 LCU) | ~$18 |
| Fargate 0.25 vCPU / 0.5 GB × 1 task | ~$9 |
| RDS db.t4g.micro + 20 GB gp3 | ~$15 (free tier: $0) |
| ElastiCache cache.t4g.micro (Valkey) | ~$9 |
| Public IPv4 (ALB ×2, task ×1) | ~$11 |
| Secrets Manager (3 secrets) | ~$1.2 |
| CloudFront, S3, ECR, CloudWatch, SNS | ~$1-3 |
| **Total** | **~$55-65 (≈ $2 per day)** |

`./scripts/destroy.sh` deletes the app stack between study sessions. The bootstrap stack (state bucket +
ECR) costs cents, so a full re-deploy takes ~20 minutes and costs only the hours it runs.
