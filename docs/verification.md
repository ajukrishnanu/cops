# Verification and demo checklist

Set once in your shell:
```bash
URL=$(terraform -chdir=infra/app output -raw app_url)
ALB=$(terraform -chdir=infra/app output -raw alb_dns_name)
```

## 1. Application path works
```bash
curl -s $URL/api/health | python3 -m json.tool
```
Expect `"status": "ok"` and `details.database` = `{"status":"up","version":"PostgreSQL 16.x","ssl":true}`,
`details.redis.status = "up"`, `details.api.version = <git sha>`.
```bash
curl -s $URL/api/v1/products       # { success, data: [3 seeded products], meta }
curl -sI $URL/ | grep -iE 'strict-transport|x-cache'   # HSTS from CloudFront, Hit/Miss from cache
```
Open `$URL` in the browser (health card, products) and `$URL/api/docs` (Swagger).

## 2. Security works (these must FAIL)
```bash
curl -s -o /dev/null -w "%{http_code}\n" http://$ALB/api/health      # timeout/000: ALB only admits CloudFront IPs
DB=$(terraform -chdir=infra/app output -raw db_endpoint); nc -vz -w 3 $DB 5432    # no route, not public
```
From inside a task (ECS Exec, see deployment.md):
```bash
node -e "require('pg');" && echo "app user cannot drop tables:" \
  && node -e "const {Client}=require('pg');const c=new Client({host:process.env.DB_HOST,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME,ssl:{rejectUnauthorized:false}});c.connect().then(()=>c.query('DROP TABLE products')).catch(e=>console.log(e.message)).finally(()=>c.end())"
```
Expect `must be owner of table products`.

## 3. Resilience works
```bash
# Kill the running task: ECS starts a replacement, ALB routes to it (watch the health card come back)
TASK=$(aws ecs list-tasks --cluster cops --service-name cops-api --query 'taskArns[0]' --output text)
aws ecs stop-task --cluster cops --task $TASK --reason "resilience demo"
aws ecs describe-services --cluster cops --services cops-api --query 'services[0].events[:5].message'
```
Rollback demo: deploy a commit whose `/api/health/live` returns 500. The circuit breaker rolls back and
the site keeps working.

## 4. Infrastructure inventory (read-only)
```bash
terraform -chdir=infra/app state list | wc -l
aws ecs describe-task-definition --task-definition cops-api \
  --query 'taskDefinition.containerDefinitions[].{name:name,readonly:readonlyRootFilesystem,secrets:secrets[].name}'
aws rds describe-db-instances --db-instance-identifier cops-db \
  --query 'DBInstances[0].{public:PubliclyAccessible,encrypted:StorageEncrypted,secret:MasterUserSecret.SecretStatus}'
aws elasticache describe-replication-groups --replication-group-id cops-cache \
  --query 'ReplicationGroups[0].{tls:TransitEncryptionEnabled,auth:AuthTokenEnabled,engine:Engine}'
aws ecr describe-image-scan-findings --repository-name cops-api --image-id imageTag=<sha> --query 'imageScanFindings.findingSeverityCounts'
```

## Demo script (~12 min)
1. **Architecture** (3 min): diagram page. Request flow, security layers table, why each service.
2. **Code and containers** (3 min): NestJS modules (health, products, config validation), the migrate init
   container + advisory lock + least-privilege role, the multi-stage Dockerfile (prod-deps stage, no npm,
   non-root, read-only FS). `docker compose up` locally.
3. **IaC** (2 min): walk through `infra/app/*.tf` and `terraform plan`. Show bootstrap vs app stacks.
4. **CI/CD** (2 min): a PR running CI (tests, Trivy, terraform validate), merge, Deploy job with OIDC.
5. **Proof** (2 min): live site over HTTPS, Swagger, CloudWatch JSON logs, the failing security checks,
   the stop-task demo.

## Screenshot list
- [ ] Site at the CloudFront URL, all **up**, PostgreSQL **TLS**
- [ ] Swagger UI at `/api/docs`
- [ ] ECS service: Deployments + Events tab (rolling deploy, circuit breaker enabled)
- [ ] Task definition: 2 containers, secrets (names only), read-only root FS
- [ ] RDS Configuration (encryption, not public), Secrets Manager rotation on the master secret
- [ ] ElastiCache (Valkey, encryption in transit/at rest)
- [ ] CloudFront behaviors (`/api/*` → ALB, default → S3)
- [ ] Security group chain (ALB → API → DB/cache)
- [ ] CloudWatch Logs Insights query on JSON logs, alarms list
- [ ] GitHub Actions: CI + Deploy runs
- [ ] `terraform apply` output / `state list`
