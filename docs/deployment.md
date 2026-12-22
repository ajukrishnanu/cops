# Deploying, operating and tearing down

First-time build of the AWS resources: [aws-console-setup.md](aws-console-setup.md). This page covers what
you do after that: shipping new versions, looking at a running system, rolling back, and stopping costs.

## 1. Deploy a new API version
1. Commit, then build and push an image tagged with the commit:
   ```bash
   ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   REGISTRY=$ACCOUNT_ID.dkr.ecr.ap-south-1.amazonaws.com
   TAG=$(git rev-parse --short=12 HEAD)
   aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin $REGISTRY
   docker build --platform linux/amd64 --build-arg APP_VERSION=$TAG -t $REGISTRY/cops-api:$TAG backend
   docker push $REGISTRY/cops-api:$TAG
   ```
   ECR tags are **immutable**: a tag always means the same image, so pushing the same tag twice fails.
2. **ECS → Task definitions → cops-api → latest revision → Create new revision → JSON**. Change `<TAG>` in
   both `image` fields and in both `APP_VERSION` values.
3. **Clusters → cops → Services → cops-api → Update service**: select the new revision, then **Update**.
4. Watch the **Deployments** and **Events** tabs. ECS:
   1. starts a new task: `migrate` applies pending migrations, then `api` starts;
   2. waits until the ALB health checks pass;
   3. drains the old task (30 s) and stops it. Capacity never drops below 100%: no downtime.

   If the new tasks keep failing, the **circuit breaker** rolls back to the previous revision on its own.

## 2. Deploy a new frontend
```bash
cd frontend && npm ci && npm run build
```
1. Upload `dist/` to the `cops-web-…` bucket as in setup step 11 (`assets/` with the long cache,
   `index.html` with `no-cache`). Old hashed files can stay; nothing references them any more.
2. **CloudFront → distribution → Invalidations → Create**: `/index.html` and `/`. Edge locations then fetch
   the new `index.html`, which points at the new asset files.

## 3. Rollback
- **API:** Update service → choose the **previous task definition revision**. Its image tag is still in
  ECR, so nothing needs rebuilding.
- **Frontend:** check out the old commit, build, and upload again.
- ⚠️ **Migrations are not rolled back automatically.** Write them backward-compatible (add a column first,
  remove the old one in a later release), so the previous version still works with the new schema.

## 4. Operating it
| Want to… | Console | CLI |
|---|---|---|
| Read logs | CloudWatch → Log groups → `/ecs/cops-api` (streams `api/…` and `migrate/…`) | `aws logs tail /ecs/cops-api --follow` |
| Query JSON logs | CloudWatch → Logs Insights: `fields @timestamp, level, context, message \| filter level = "error" \| sort @timestamp desc` | — |
| See why a task stopped | ECS → service → Tasks → **Stopped** filter → task → Stopped reason | `aws ecs describe-tasks …` |
| Re-run migrations | Update service → **Force new deployment** (every new task runs `migrate` first) | `aws ecs update-service --cluster cops --service cops-api --force-new-deployment` |
| Read a secret | Secrets Manager → secret → **Retrieve secret value** | `aws secretsmanager get-secret-value --secret-id cops/db-app` |

**Shell inside a running container** (like `docker exec`). It needs ECS Exec on and the
[Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html)
installed:
```bash
TASK=$(aws ecs list-tasks --cluster cops --service-name cops-api --query 'taskArns[0]' --output text)
aws ecs execute-command --cluster cops --task "$TASK" --container api --interactive --command "sh"
```

**Database access.** The DB has no public access by design. Use ECS Exec into the `api` container and query
with `node -e` and `pg` (example in verification.md §2).

## 5. Stop paying between study sessions
**Scripted** ([scripts/aws-dev.sh](../scripts/aws-dev.sh), needs the AWS CLI and `jq`):

| Command | Does | Left billed |
|---|---|---|
| `scripts/aws-dev.sh status` | shows RDS, cache, ALB, ECS, targets, CloudFront | — |
| `scripts/aws-dev.sh pause` | ECS to 0 tasks, stops RDS | ALB + cache, ~$1.2/day |
| `scripts/aws-dev.sh stop` | pause, then **deletes** the ALB and the cache | storage and secrets, a few $/month |
| `scripts/aws-dev.sh start` | recreates/starts whatever is missing, then 1 API task (~15–20 min after `stop`) | — |

`stop` saves the ALB's `X-Origin-Verify` value in SSM Parameter Store `/cops/origin-secret` (free) so
`start` can rebuild the rule. A recreated ALB has a new DNS name: `start` updates the CloudFront origin, and
registers a new task definition revision if the cache endpoint changed.

By hand in the Console, two options.

**A. Pause (about 10 minutes to resume).** Keeps the setup, cuts most of the cost:
- ECS service → Update → desired tasks **0** (and set auto scaling min to 0).
- RDS → cops-db → Actions → **Stop temporarily**. AWS starts it again automatically after 7 days.
- Still billed: the ALB plus its public IPs (~$0.8/day) and ElastiCache (~$0.3/day, can't be stopped).

To resume: start RDS, wait until it's *Available*, then set desired tasks back to 1.

**B. Full teardown.** Delete in this order: later items depend on earlier ones.
1. **CloudFront**: Disable the distribution, wait until *Deployed*, then Delete. Then delete the
   `cops-spa-rewrite` function and the OAC (Security → Origin access).
2. **ECS**: service → Delete (force). Then delete the cluster `cops`. Deregister the task definitions if you
   want a clean list.
3. **EC2**: Load balancer `cops-alb`, then target group `cops-api`.
4. **ElastiCache**: delete `cops-cache` (no final backup), then subnet group `cops-cache`.
5. **RDS**: delete `cops-db`. Untick the final snapshot, untick "retain automated backups", and type
   *delete me*. This also deletes the master secret. When it's gone, delete subnet group `cops-db` and
   parameter group `cops-postgres16`.
6. **Secrets Manager**: delete `cops/db-app` and `cops/cache-auth-token`. The Console enforces a 7–30 day
   recovery window (about $0.40/month each meanwhile). To delete at once:
   `aws secretsmanager delete-secret --secret-id cops/db-app --force-delete-without-recovery`.
7. **S3**: Empty `cops-web-…`, then Delete.
8. **ECR**: delete `cops-api`. Or keep it: a few images cost cents per month.
9. **CloudWatch**: log group `/ecs/cops-api`, the alarms. **SNS**: topic `cops-alerts`.
10. **IAM**: roles `cops-ecs-execution` and `cops-api-task`.
11. **VPC**: delete the 4 security groups, then **Your VPCs → cops-vpc → Delete**. That removes the subnets,
    route tables and internet gateway too.
12. Check **Resource Groups & Tag Editor** (all regions, tag `Project=cops`) for anything left. Check
    **Billing → Bills** the next day.

At the end of the course, also delete the `cops-admin` access key and the budget.

## Troubleshooting
| Symptom | Likely cause / fix |
|---|---|
| Task stops with `CannotPullContainerError` | Image tag not in ECR, or the task can't reach ECR: check Public IP is on and `cops-api` outbound allows all |
| `ResourceInitializationError: unable to pull secrets` | Execution role inline policy doesn't match the secret ARNs, or there's no outbound internet |
| `migrate` exits 1, `api` never starts | Read the `migrate/…` log stream. Usually a wrong `DB_ENDPOINT`, the missing initial database `cops`, or the `cops-db` SG not allowing `cops-api` |
| Health shows Redis **down** | `REDIS_TLS` must be `true`; token in the secret must match ElastiCache AUTH; `cops-cache` SG must allow `cops-api` |
| Target group shows *unhealthy* / tasks restart in a loop | Health check path must be `/api/health/live` on port 3000; `cops-api` SG must allow 3000 from `cops-alb` |
| Site loads, `/api` calls return **403** | Request reached the ALB without the right header: the CloudFront origin header and the ALB rule value must be identical |
| `/api` returns **502/504** | No healthy targets. Look at ECS service Events |
| `/api` returns the React page | Behavior `/api/*` missing, or ordered below the default |
| Blank page or **AccessDenied** XML | Bucket policy from CloudFront not pasted, or files uploaded inside a `dist/` folder instead of at the bucket root |
| Old frontend after upload | Invalidate `/index.html`, then hard-refresh |
