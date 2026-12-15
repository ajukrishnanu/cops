# AWS Console setup, step by step

You build the whole production-shaped stack by hand in the AWS Console. Diagram and reasoning:
[architecture.md](architecture.md). Everyday deploys, operations and teardown: [deployment.md](deployment.md).

**Region:** `ap-south-1` (Mumbai) for everything except Billing, Budgets and IAM, which are global. Check
the region selector at the top right before each step.

**Time:** about 1.5–2 hours the first time. RDS and CloudFront each take 5–15 minutes to become ready, so
start them and move on.

**Cost:** about $2 a day while everything runs (see architecture.md §6). Tear it down when you finish
(deployment.md §5).

**Tag everything** with `Project = cops`. Most create pages have a Tags section. Tags let you find leftovers
later in **Resource Groups & Tag Editor** and group costs in Cost Explorer.

## Values you will collect
Keep a scratch file outside the repo (never commit it) and fill it in as you go:

| Name | Where it comes from | Used in |
|---|---|---|
| `ACCOUNT_ID` | top-right account menu | ECR, IAM policy, task definition |
| `ORIGIN_SECRET` | you generate it (step 3) | ALB rule, CloudFront origin header |
| `DB_APP_PASSWORD` | you generate it (step 3) | `cops/db-app` secret |
| `CACHE_TOKEN` | you generate it (step 3) | `cops/cache-auth-token` secret, ElastiCache |
| `DB_ENDPOINT` | RDS → cops-db → Connectivity | task definition |
| `RDS_MASTER_SECRET_ARN` | RDS → cops-db → Configuration → Master credentials ARN | task definition |
| `DB_APP_SECRET_ARN`, `CACHE_SECRET_ARN` | Secrets Manager → secret → Secret ARN | task definition |
| `CACHE_ENDPOINT` | ElastiCache → cops-cache → Primary endpoint (without `:6379`) | task definition |
| `TAG` | `git rev-parse --short=12 HEAD` | image tag, task definition |
| `ALB_DNS` | EC2 → Load balancers → cops-alb | CloudFront origin |
| `CLOUDFRONT_URL` | CloudFront → distribution → Domain name | opening the app |

## 0. Account safety (once)
1. Turn on **MFA** for the root user. Don't use root for daily work.
2. **IAM → Users → Create user** `cops-admin`. Attach the `AdministratorAccess` policy, then turn on MFA.
3. On that user, **Security credentials → Create access key → Command Line Interface**. On your laptop, run
   `aws configure` (region `ap-south-1`) and check it with `aws sts get-caller-identity`. You need the CLI
   for one thing the Console can't do: pushing the Docker image (step 7).
4. **Billing → Budgets → Create budget → Monthly cost budget**: set $15, with alerts to your email.

## 1. VPC and subnets
**VPC → Create VPC → "VPC and more"**:

| Setting | Value |
|---|---|
| Name tag auto-generation | `cops` |
| IPv4 CIDR | `10.20.0.0/16` |
| Number of AZs | 2 (ap-south-1a, ap-south-1b) |
| Public subnets | 2: `10.20.0.0/24`, `10.20.1.0/24` (open "Customize subnets CIDR blocks") |
| Private subnets | 2: `10.20.10.0/24`, `10.20.11.0/24` |
| NAT gateways | **None** (a NAT gateway costs ~$32 a month) |
| VPC endpoints | **None** |
| DNS hostnames, DNS resolution | both enabled |

The wizard creates the internet gateway, a public route table (`0.0.0.0/0 → igw`) and private route tables
with **no** internet route. Rename the private subnets `cops-data-1a` and `cops-data-1b`: RDS and Valkey
live there.

Optional hardening: **Security groups → default SG of cops-vpc**, then delete its inbound and outbound rules
so nothing can use it by accident.

## 2. Security groups (the chain)
**EC2 → Security groups → Create**, all in `cops-vpc`. Create the four groups first with no rules, then add
the rules. The rules reference each other, so every group must exist before you can add them.

| Group | Inbound | Outbound |
|---|---|---|
| `cops-alb` | HTTP 80, source **Prefix list** `com.amazonaws.global.cloudfront.origin-facing` | delete the default rule; add Custom TCP 3000 → `cops-api` |
| `cops-api` | Custom TCP 3000, source `cops-alb` | keep All traffic → `0.0.0.0/0` (needed for ECR, Secrets Manager, CloudWatch, RDS, Valkey) |
| `cops-db` | PostgreSQL 5432, source `cops-api` | default |
| `cops-cache` | Custom TCP 6379, source `cops-api` | default |

Why: each layer accepts traffic only from the layer in front of it. Rules point at security groups rather
than IPs, so they keep working as tasks come and go.

## 3. Secrets Manager
Generate three random values on your laptop:
```bash
openssl rand -hex 20   # ORIGIN_SECRET
openssl rand -hex 16   # DB_APP_PASSWORD
openssl rand -hex 16   # CACHE_TOKEN
```
Hex characters only, so nothing ever needs escaping in a connection string or AUTH token.

**Secrets Manager → Store a new secret**:
1. **Other type of secret**, key/value pairs `username = cops_app` and `password = <DB_APP_PASSWORD>`. Name:
   `cops/db-app`.
2. **Other type of secret**, **Plaintext** tab: replace everything with just `<CACHE_TOKEN>` (no JSON).
   Name: `cops/cache-auth-token`.

Copy both **Secret ARNs**. `ORIGIN_SECRET` stays in your scratch file: it only blocks traffic that doesn't
come through CloudFront.

The RDS master password is **not** created here. RDS generates it and rotates it itself (step 4).

## 4. RDS PostgreSQL
**RDS → Subnet groups → Create**: name `cops-db`, VPC `cops-vpc`, both AZs, the two **data** subnets.

**RDS → Parameter groups → Create**: family `postgres16`, type DB parameter group, name `cops-postgres16`.
Then edit it:
- `rds.force_ssl` = `1` (refuse unencrypted connections)
- `log_min_duration_statement` = `500` (log queries slower than 500 ms)

**RDS → Create database → Standard create**:

| Setting | Value |
|---|---|
| Engine | PostgreSQL, latest **16.x** |
| Template | Free tier (or Dev/Test, single instance) |
| DB instance identifier | `cops-db` |
| Master username | `cops_admin` |
| Credentials management | **Managed in AWS Secrets Manager** (AWS KMS key: default) |
| Instance class | `db.t4g.micro` |
| Storage | gp3, 20 GiB, **storage autoscaling off** |
| VPC / subnet group | `cops-vpc` / `cops-db` |
| Public access | **No** |
| Security group | `cops-db` only (remove `default`) |
| Additional configuration → Initial database name | **`cops`** (easy to miss; without it the app has no database) |
| DB parameter group | `cops-postgres16` |
| Backup retention | 1 day |
| Encryption | enabled (default key) |
| Log exports | PostgreSQL log |
| Auto minor version upgrade | on |
| Deletion protection | off (study) |

Creating it takes about 10 minutes. When it's ready, copy the **Endpoint** (`DB_ENDPOINT`). From
Configuration, copy the **Master credentials ARN** (`RDS_MASTER_SECRET_ARN`, the secret whose name starts
with `rds!db-`).

Two database users:
- `cops_admin` (master) is used only by the `migrate` container, to create tables.
- `cops_app` (data only) is used by the API. The migrate container creates or updates this role from the
  `cops/db-app` secret on every deploy.

## 5. ElastiCache Valkey
**ElastiCache → Subnet groups → Create**: name `cops-cache`, VPC `cops-vpc`, the two **data** subnets.

**ElastiCache → Valkey caches → Create**. Choose **Design your own cache → Node-based cluster**, not
Serverless:

| Setting | Value |
|---|---|
| Cluster mode | Disabled |
| Name | `cops-cache` |
| Engine version | 8.x |
| Node type | `cache.t4g.micro` |
| Number of replicas | 0 (Multi-AZ and auto-failover off) |
| Subnet group | `cops-cache` |
| Security group | `cops-cache` only |
| Encryption at rest | on |
| Encryption in transit | on |
| Access control | **AUTH default user access**, token = `<CACHE_TOKEN>` |
| Automatic backups | off (cache data can be rebuilt; Postgres holds the real data) |

When it's ready, copy the **Primary endpoint** without the port (`CACHE_ENDPOINT`).

## 6. CloudWatch log group
**CloudWatch → Log groups → Create**: name `/ecs/cops-api`, retention **2 weeks**. (The default "never
expire" slowly costs money.)

## 7. ECR and the API image
**ECR → Private repositories → Create**: name `cops-api`, tag immutability **Immutable**. Then, under the
repository's settings:
- Image scanning: **Scan on push** on.
- **Lifecycle policy → Create rule**: "Image count more than 15 → expire".

Push the image from the repo root. This is the same as the repository's "View push commands" button, but
tagged with the git commit:
```bash
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT_ID.dkr.ecr.ap-south-1.amazonaws.com
TAG=$(git rev-parse --short=12 HEAD)        # commit first: the tag should match the code
aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin $REGISTRY
docker build --platform linux/amd64 --build-arg APP_VERSION=$TAG -t $REGISTRY/cops-api:$TAG backend
docker push $REGISTRY/cops-api:$TAG
```
In the Console, open the image and check its scan findings.

## 8. IAM roles for ECS
**IAM → Roles → Create role → AWS service → Elastic Container Service → Elastic Container Service Task**.

**`cops-ecs-execution`.** ECS itself uses this role *before* your code runs, to pull the image, read secrets
and write logs.
- Attach the managed policy `AmazonECSTaskExecutionRolePolicy`.
- After creating it: **Add permissions → Create inline policy → JSON**, named `read-cops-secrets`:
```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "secretsmanager:GetSecretValue",
    "Resource": [
      "arn:aws:secretsmanager:ap-south-1:<ACCOUNT_ID>:secret:cops/*",
      "arn:aws:secretsmanager:ap-south-1:<ACCOUNT_ID>:secret:rds!db-*"
    ]
  }]
}
```

**`cops-api-task`.** This is the identity your code runs as. The API calls no AWS APIs yet, so it gets no
managed policies, only this inline policy `ecs-exec`, so you can open a shell in a running container:
```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel",
               "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"],
    "Resource": "*"
  }]
}
```

## 9. Load balancer
**EC2 → Target groups → Create**:

| Setting | Value |
|---|---|
| Target type | **IP addresses** (Fargate tasks register by private IP) |
| Name | `cops-api` |
| Protocol / port | HTTP / 3000 |
| VPC | `cops-vpc` |
| Health check path | `/api/health/live` |
| Advanced | healthy 2, unhealthy 3, timeout 5 s, interval 15 s, success codes 200 |

Register **no** targets; ECS does that. After creating it: **Attributes → Edit → Deregistration delay
30 s**.

**EC2 → Load balancers → Create → Application Load Balancer**:
- Name `cops-alb`, internet-facing, IPv4.
- VPC `cops-vpc`, both **public** subnets.
- Security group `cops-alb` only.
- Listener HTTP:80 → forward to `cops-api` (the wizard requires one; you change it next).

Then lock it to CloudFront. Open **cops-alb → Listeners → HTTP:80**:
1. **Edit the default action** to **Return fixed response**: 403, `text/plain`, body `Forbidden`.
2. **Add rule**, priority 10. Condition **HTTP header** `X-Origin-Verify` = `<ORIGIN_SECRET>`. Action:
   forward to `cops-api`.
3. Load balancer **Attributes**: turn on **Drop invalid header fields**.

Copy the ALB **DNS name** (`ALB_DNS`).

## 10. ECS cluster, task definition and service
**ECS → Clusters → Create**: name `cops`, infrastructure **AWS Fargate** only, Container Insights off
(it costs extra).

**Task definitions → Create new → Create with JSON.** Replace every `<...>` value:
```json
{
  "family": "cops-api",
  "requiresCompatibilities": ["FARGATE"],
  "networkMode": "awsvpc",
  "cpu": "256",
  "memory": "512",
  "runtimePlatform": { "operatingSystemFamily": "LINUX", "cpuArchitecture": "X86_64" },
  "executionRoleArn": "arn:aws:iam::<ACCOUNT_ID>:role/cops-ecs-execution",
  "taskRoleArn": "arn:aws:iam::<ACCOUNT_ID>:role/cops-api-task",
  "volumes": [{ "name": "tmp" }, { "name": "ssm-lib" }, { "name": "ssm-log" }],
  "containerDefinitions": [
    {
      "name": "migrate",
      "image": "<ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/cops-api:<TAG>",
      "essential": false,
      "command": ["node", "dist/libs/migrate.js"],
      "readonlyRootFilesystem": true,
      "environment": [
        { "name": "NODE_ENV", "value": "production" },
        { "name": "APP_VERSION", "value": "<TAG>" },
        { "name": "LOG_FORMAT", "value": "json" },
        { "name": "LOG_LEVEL", "value": "info" },
        { "name": "DB_HOST", "value": "<DB_ENDPOINT>" },
        { "name": "DB_PORT", "value": "5432" },
        { "name": "DB_NAME", "value": "cops" },
        { "name": "DB_SSL", "value": "true" },
        { "name": "REDIS_HOST", "value": "<CACHE_ENDPOINT>" },
        { "name": "REDIS_PORT", "value": "6379" },
        { "name": "REDIS_TLS", "value": "true" }
      ],
      "secrets": [
        { "name": "DB_USER", "valueFrom": "<RDS_MASTER_SECRET_ARN>:username::" },
        { "name": "DB_PASSWORD", "valueFrom": "<RDS_MASTER_SECRET_ARN>:password::" },
        { "name": "APP_DB_USER", "valueFrom": "<DB_APP_SECRET_ARN>:username::" },
        { "name": "APP_DB_PASSWORD", "valueFrom": "<DB_APP_SECRET_ARN>:password::" },
        { "name": "REDIS_PASSWORD", "valueFrom": "<CACHE_SECRET_ARN>" }
      ],
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": { "awslogs-group": "/ecs/cops-api", "awslogs-region": "ap-south-1", "awslogs-stream-prefix": "migrate" }
      }
    },
    {
      "name": "api",
      "image": "<ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/cops-api:<TAG>",
      "essential": true,
      "portMappings": [{ "containerPort": 3000, "protocol": "tcp" }],
      "dependsOn": [{ "containerName": "migrate", "condition": "SUCCESS" }],
      "readonlyRootFilesystem": true,
      "linuxParameters": { "initProcessEnabled": true },
      "stopTimeout": 30,
      "mountPoints": [
        { "sourceVolume": "tmp", "containerPath": "/tmp" },
        { "sourceVolume": "ssm-lib", "containerPath": "/var/lib/amazon" },
        { "sourceVolume": "ssm-log", "containerPath": "/var/log/amazon" }
      ],
      "environment": [
        { "name": "NODE_ENV", "value": "production" },
        { "name": "APP_VERSION", "value": "<TAG>" },
        { "name": "LOG_FORMAT", "value": "json" },
        { "name": "LOG_LEVEL", "value": "info" },
        { "name": "PORT", "value": "3000" },
        { "name": "SWAGGER_ENABLED", "value": "true" },
        { "name": "DB_HOST", "value": "<DB_ENDPOINT>" },
        { "name": "DB_PORT", "value": "5432" },
        { "name": "DB_NAME", "value": "cops" },
        { "name": "DB_SSL", "value": "true" },
        { "name": "DB_POOL_MAX", "value": "5" },
        { "name": "REDIS_HOST", "value": "<CACHE_ENDPOINT>" },
        { "name": "REDIS_PORT", "value": "6379" },
        { "name": "REDIS_TLS", "value": "true" }
      ],
      "secrets": [
        { "name": "DB_USER", "valueFrom": "<DB_APP_SECRET_ARN>:username::" },
        { "name": "DB_PASSWORD", "valueFrom": "<DB_APP_SECRET_ARN>:password::" },
        { "name": "REDIS_PASSWORD", "valueFrom": "<CACHE_SECRET_ARN>" }
      ],
      "healthCheck": {
        "command": ["CMD", "node", "dist/healthcheck.js"],
        "interval": 15, "timeout": 5, "retries": 3, "startPeriod": 30
      },
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": { "awslogs-group": "/ecs/cops-api", "awslogs-region": "ap-south-1", "awslogs-stream-prefix": "api" }
      }
    }
  ]
}
```
What to notice:
- **Two containers in one task.** `migrate` runs the migrations, seeds and `cops_app` role, then exits.
  `api` starts only if it exited 0 (`dependsOn … SUCCESS`).
- **`secrets` vs `environment`.** Secret values are fetched at task start and never appear in the task
  definition. `ARN:username::` picks one key from a JSON secret.
- **Read-only root filesystem.** Only the mounted volumes are writable. The `ssm-*` volumes and
  `initProcessEnabled` are what ECS Exec needs.
- **Pool size.** `db.t4g.micro` allows about 80 connections. 3 tasks × 5 connections is safe.

**Clusters → cops → Services → Create**:

| Section | Setting |
|---|---|
| Compute | Capacity provider strategy: `FARGATE` weight 1 (`FARGATE_SPOT` is ~70% cheaper; AWS can stop it with 2 minutes' notice) |
| Deployment configuration | family `cops-api` (latest revision), service name `cops-api`, desired tasks 1 |
| Deployment options | rolling update, min healthy 100%, max 200%, **circuit breaker with rollback** on, health check grace period 90 s |
| Networking | `cops-vpc`, both **public** subnets, security group `cops-api` only, **Public IP on** |
| Load balancing | ALB, existing `cops-alb`, container `api 3000`, existing listener 80, existing target group `cops-api` |
| Service auto scaling | min 1, max 3, target tracking `ECSServiceAverageCPUUtilization` 60%, scale-out cooldown 60 s, scale-in cooldown 180 s |
| Troubleshooting | turn on **ECS Exec**, if your Console shows the option |

Why public IPs: without a NAT gateway, tasks need one to reach ECR, Secrets Manager and CloudWatch. The
`cops-api` security group still accepts traffic only from the ALB.

If the Console doesn't offer ECS Exec, turn it on afterwards:
```bash
aws ecs update-service --cluster cops --service cops-api --enable-execute-command --force-new-deployment
```

Watch **Service → Deployments and Events** until there is 1 running task and the target group shows it as
**healthy**. If it fails, see the troubleshooting table in deployment.md.

## 11. Frontend bucket
**S3 → Create bucket**:
- Name `cops-web-<ACCOUNT_ID>` (bucket names are global).
- Object Ownership **ACLs disabled**.
- **Block all public access** on.
- Default encryption SSE-S3.

Build the site:
```bash
cd frontend && npm ci && npm run build      # output in frontend/dist
```
Upload **the contents of** `dist/`, not the folder itself:
- **Upload → Add folder** for `assets/`. Under Properties → Metadata, add `Cache-Control` =
  `public,max-age=31536000,immutable`. The file names contain a content hash, so they can be cached
  forever.
- **Upload → Add files** for `index.html` and any other top-level files, with `Cache-Control` = `no-cache`,
  so browsers always re-check which assets are current.

The bucket policy comes from CloudFront in the next step.

## 12. CloudFront
**CloudFront → Functions → Create function** `cops-spa-rewrite` (cloudfront-js-2.0). Paste this, then
**Save** and **Publish**:
```js
function handler(event) {
  var request = event.request;
  if (request.uri.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
```
A path with no file extension, such as `/orders/42`, is a React route, so CloudFront serves `index.html`.

**CloudFront → Create distribution.** If the Console asks you to choose a pricing plan, the free plan is
enough for this project; otherwise use pay-as-you-go.
1. **Origin:** the S3 bucket `cops-web-…`. Origin access **Origin access control (recommended)**; create a
   new OAC with the defaults.
2. **Default cache behavior:**
   - viewer protocol **Redirect HTTP to HTTPS**, methods GET/HEAD
   - cache policy **CachingOptimized**
   - response headers policy **SecurityHeadersPolicy**
   - function associations → Viewer request → CloudFront Functions → `cops-spa-rewrite`
3. **WAF:** do not enable (it costs extra; production would).
4. **Settings:**
   - Price class **North America, Europe, Asia, Middle East, and Africa**
   - **Default root object** `index.html`
   - HTTP/2 and HTTP/3, IPv6 on
5. Create it. Then copy the **bucket policy** from the banner (or from the S3 origin's edit page) into
   **S3 → cops-web-… → Permissions → Bucket policy**. It allows only this distribution to read the bucket.

Add the API path:
1. **Origins → Create origin**: domain `<ALB_DNS>`, protocol **HTTP only**, port 80. Under **Add custom
   header**, set `X-Origin-Verify` = `<ORIGIN_SECRET>`.
2. **Behaviors → Create behavior**, path pattern `/api/*`, origin = the ALB:
   - redirect HTTP to HTTPS
   - allowed methods **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**
   - cache policy **CachingDisabled**
   - origin request policy **AllViewerExceptHostHeader**
   - no function

Deploying takes about 5–10 minutes. Copy the **Distribution domain name**
(`CLOUDFRONT_URL = https://dxxxx.cloudfront.net`).

Why one CloudFront for both: the browser sees a single origin, so there's no CORS. HTTPS comes free with the
`*.cloudfront.net` certificate, without buying a domain.

## 13. Check it
- Open `CLOUDFRONT_URL`. All rows should say **up**, and PostgreSQL should show **TLS**.
- Open `CLOUDFRONT_URL/api/docs` for Swagger.
- `http://<ALB_DNS>/api/health` should time out: the ALB only admits CloudFront.
- More checks and the demo script: [verification.md](verification.md).

## 14. Alerts (optional)
**SNS → Topics → Create** (Standard) `cops-alerts`, with an email subscription. Confirm the subscription
email, or nothing is delivered.

**CloudWatch → Alarms → Create alarm**, each with action "send to `cops-alerts`":

| Alarm | Metric | Condition |
|---|---|---|
| `cops-api-5xx` | ApplicationELB `HTTPCode_Target_5XX_Count` (per target group), Sum, 5 min | > 10 |
| `cops-api-unhealthy-targets` | ApplicationELB `UnHealthyHostCount`, Max, 1 min, 3 datapoints | > 0 |
| `cops-api-cpu-high` | ECS `CPUUtilization` (cluster cops, service cops-api), Avg, 1 min, 5 datapoints | > 85 |
| `cops-db-cpu-high` | RDS `CPUUtilization` (cops-db), Avg, 5 min, 2 datapoints | > 80 |
| `cops-db-storage-low` | RDS `FreeStorageSpace`, Min, 5 min | < 2147483648 (2 GiB) |

## Secrets map
| Secret | Created by | Read by | Rotation |
|---|---|---|---|
| `rds!db-…` (master) | RDS | `migrate` only | automatic, every 7 days |
| `cops/db-app` | you | `migrate` (creates/updates the role), `api` | edit the secret value, then force a new deployment |
| `cops/cache-auth-token` | you | `migrate`, `api` | ElastiCache → modify AUTH token (rotate strategy), update the secret, then force a new deployment |
