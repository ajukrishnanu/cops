# Three levels: study, production-shaped, full production

COPS went through two of these. Knowing all three, and the cost and risk of each step, is how you answer
"how would you run this in production?".

| Area | ① Study (archived) | ② Production-shaped (**built now**) | ③ Full production |
|---|---|---|---|
| Cost / month | ~$0 (free tier) | ~$55-65, or ~$2/day, paused or torn down between sessions | ~$150-400+ |
| Provisioning | console clicks | **console clicks** with a step-by-step guide | infrastructure as code, changes reviewed in PRs, policy checks |
| Accounts | 1 account | 1 account, tagged | AWS Organizations: dev / staging / prod accounts, SSO, SCPs |
| Network | default VPC | custom VPC, 2 AZs, isolated data subnets, SG chain, no NAT | + private app subnets, NAT per AZ or VPC endpoints, flow logs |
| Edge | Elastic IP, HTTP | **CloudFront** HTTPS (default domain), ALB locked to CloudFront | + Route 53 domain, ACM on ALB (end-to-end TLS), **WAF**, Shield |
| Frontend | nginx container | **S3 + CloudFront** (OAC) | same + per-environment configs |
| API compute | 1 EC2 + Compose | **ECS Fargate** 1-3 tasks, CPU autoscaling, rolling deploy, circuit breaker | min 2 tasks in private subnets, blue/green or canary (CodeDeploy) |
| Database | RDS micro single-AZ | RDS, managed + rotated master secret, least-privilege app user, force TLS, slow-query logs | **Multi-AZ** or Aurora, RDS Proxy, 14-35 day PITR, deletion protection, cross-region backups |
| Cache | Redis container | **ElastiCache Valkey**, TLS + AUTH | replica + automatic failover |
| Async work | — | — (Part 3) | **SQS** FIFO + worker service, DLQ |
| Secrets | SSM → `.env` on disk | **Secrets Manager** injected into tasks | + rotation for app credentials, KMS CMKs |
| Containers | non-root | non-root, read-only root FS, no package managers, Trivy in CI, ECR scan, immutable SHA tags | + image signing, admission policies, distroless images |
| CI/CD | ssh script | **GitHub Actions** CI; manual deploy (push image, new task definition revision) | CD with OIDC role, staging environment, approvals, smoke/e2e tests, canary analysis |
| Observability | `docker logs` | **CloudWatch** JSON logs, 5 alarms → SNS email, budget | dashboards, tracing (OpenTelemetry/X-Ray), SLOs, on-call paging |
| Data safety | RDS default backups | 1-day backups, no deletion protection | tested restores, RPO/RTO defined, AWS Backup |

## What it takes to go from ② to ③ in COPS
Mostly variables and small additions; the code doesn't change:
1. `api_min_count = 2`, `db_multi_az = true`, `db_backup_retention_days = 14`, `db_deletion_protection = true`.
2. Add a NAT gateway (or VPC endpoints for ECR, Secrets Manager, Logs, S3) and move tasks to private subnets.
3. Buy a domain → Route 53 zone → ACM certificates → CloudFront alias + HTTPS listener on the ALB.
4. Attach WAF (AWS managed rule groups) to CloudFront.
5. Split CI roles (read-only plan on PRs, scoped apply on main); add a staging environment.

## Scaling checklist (what to say when asked)
1. Stateless API → ECS adds tasks behind the ALB (already autoscaling on CPU).
2. Correctness under concurrency lives in Postgres (constraints, row locks, atomic updates), so adding
   tasks doesn't break it.
3. DB is the bottleneck: RDS Proxy for connections, Valkey for hot reads, read replicas, then a bigger instance.
4. Spikes (flash sales): queue orders in SQS, process with workers, rate-limit at the edge (WAF).
5. Static content is already served from the CDN, so the origin only handles API calls.

## Security checklist
HTTPS everywhere · least-privilege IAM (execution vs task roles) · no long-lived keys ·
data tier with no internet route · secrets in a manager with rotation · parameterised SQL + DTO validation ·
least-privilege DB user · image and dependency scanning · WAF + rate limits · CloudTrail audit ·
encryption at rest and in transit · MFA everywhere.
