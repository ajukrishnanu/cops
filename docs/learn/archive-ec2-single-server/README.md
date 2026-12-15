# Archive: the single-EC2 version (Part 1, first iteration)

COPS was first deployed as **one EC2 t3.micro running Docker Compose** (nginx + Express API + Redis) with
RDS, resources created by hand in the console. It costs about $0 on the free tier. It was replaced by the
production-shaped ECS Fargate setup (see `docs/architecture.md`).

Kept for study because it's the right answer when the budget is close to zero, and because it shows
everything the managed services do for you:

| Single EC2 (this folder) | Current (ECS Fargate) |
|---|---|
| You patch the OS, install Docker, add swap | Fargate: no servers |
| `deploy-ec2.sh`: ssh + `docker compose pull/up`, short downtime | rolling deploy, circuit-breaker rollback |
| nginx container serves React | S3 + CloudFront CDN with HTTPS |
| One box = single point of failure | ALB across 2 AZs, autoscaling 1-3 tasks |
| Secrets: SSM Parameter Store → `.env` file on disk | Secrets Manager injected into the task, RDS password auto-rotated |
| Redis container | ElastiCache Valkey, TLS + AUTH |
| Console clicks (`aws-console-setup.md` in this folder) | Console clicks (`docs/aws-console-setup.md`), more services |

⚠️ These files are **not maintained**. They target the old Express backend (env vars such as `REDIS_URL`,
`/api/health` response shape), so they won't run against the current NestJS API without changes.
