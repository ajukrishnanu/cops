# Hardening the AWS stack: Console steps

Fixes found by reviewing the live stack on 22 Dec 2026, in the order to do them. Region: **Asia Pacific (Mumbai)
ap-south-1** for everything except CloudFront and WAF, which are global.

| Part | Fix | Why |
|---|---|---|
| 1 | Recreate RDS with a 20 GB disk, deletion protection, 7-day backups | 200 GB disk costs ~$26/month even while stopped |
| 2 | New image + task definition: real client IP, Swagger off, new DB secret | `req.ip` was CloudFront's IP; `/api/docs` was public |
| 3 | Internal load balancer behind a CloudFront VPC origin | The ALB was public and CloudFront reached it over plain HTTP on the internet |
| 4 | Start the service and test | |
| 5 | CloudWatch alarms to the `cops-alerts` email | Nothing told you when the site broke |
| 6 | WAF rate limit on `/api/*` | One IP could flood the API |
| 7 | CloudTrail trail (GuardDuty optional) | Keep a record of who changed what |
| 8 | Optional: 404 instead of 403 for missing files | |

The stack is paused (0 tasks, RDS stopped), so nobody is affected while you work. Until `scripts/aws-dev.sh` is
updated for the internal load balancer (see the end), use `pause` only, **not `stop`**.

---

## Part 1. Recreate the database at 20 GB

RDS cannot shrink a disk, so the instance is recreated. Nothing is lost: the `migrate` container recreates the
tables, seed data and the `cops_app` role on the next task start. (If you ever added data by hand, `pg_dump` it first.)

**1.1 Delete the old instance**
1. **RDS → Databases → cops-db → Actions → Delete.**
2. Untick **Create final snapshot**. Untick **Retain automated backups**.
3. Tick the acknowledgement, type `delete me`, **Delete**.
4. Wait until `cops-db` disappears from the list (5–10 min). The name can't be reused before that.

**1.2 Create the new instance**: **RDS → Create database**

| Section | Setting |
|---|---|
| Creation method | Standard create |
| Engine | PostgreSQL, version **16.16** |
| Templates | Free tier |
| DB instance identifier | `cops-db` (same name → same endpoint hostname, so no env change) |
| Master username | `cops_admin` |
| Credentials management | **Managed in AWS Secrets Manager** (default encryption key) |
| Instance class | `db.t4g.micro` |
| Storage type / size | **gp3, 20 GiB** |
| Storage autoscaling | Untick (or max 30 GiB) |
| Compute resource | Don't connect to an EC2 compute resource |
| VPC | `cops-vpc` |
| DB subnet group | `cops-db` |
| Public access | **No** |
| VPC security group | Choose existing → **`cops-db` only** (remove `default`) |
| Availability Zone | `ap-south-1b` |
| Certificate authority | `rds-ca-rsa2048-g1` |
| Database authentication | Password authentication |
| Monitoring | Performance Insights off, Enhanced monitoring off |
| Additional configuration → Initial database name | `cops` |
| DB parameter group | **`cops-postgres16`** (keeps `rds.force_ssl=1`) |
| Backup retention | **7 days** |
| Encryption | Enabled (default `aws/rds` key) |
| Deletion protection | **Tick Enable deletion protection** |

If the Free tier template or your account's free plan won't accept a setting (for example 7-day backups), use the
highest value it allows and carry on.

**Create database**. When the status is **Available** (about 10 min):
1. Open `cops-db` → **Configuration** tab → copy **Master credentials ARN**
   (`arn:aws:secretsmanager:ap-south-1:714856393373:secret:rds!db-…`). You need it in Part 2.
2. **Actions → Stop temporarily** if you won't finish today (it's free tier, but stopping is still good practice).

The ECS execution role already allows `secret:rds!db-*`, so no IAM change is needed.

---

## Part 2. New image and task definition revision

**2.1 Build and push the image (terminal: the Console can't build images)**

The code change is in `backend/libs/common/src/configs/server.config.ts` and `env.config.ts`: Express now trusts
`TRUST_PROXY_HOPS` proxies (default 1 for nginx locally). Commit it first: ECR tags are immutable and the tag is the
commit hash.
```bash
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT_ID.dkr.ecr.ap-south-1.amazonaws.com
TAG=$(git rev-parse --short=12 HEAD)
aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin $REGISTRY
docker build --platform linux/amd64 --build-arg APP_VERSION=$TAG -t $REGISTRY/cops-api:$TAG backend
docker push $REGISTRY/cops-api:$TAG
echo $TAG
```

**2.2 Create revision 2**: **ECS → Task definitions → cops-api → revision 1 → Create new revision → JSON**

Change these, then **Create**:

| Container | Field | New value |
|---|---|---|
| `migrate` | `image` | `714856393373.dkr.ecr.ap-south-1.amazonaws.com/cops-api:<TAG>` |
| `migrate` | env `APP_VERSION` | `<TAG>` |
| `migrate` | secret `DB_USER` → `valueFrom` | `<new master ARN>:username::` |
| `migrate` | secret `DB_PASSWORD` → `valueFrom` | `<new master ARN>:password::` |
| `api` | `image` | same as migrate |
| `api` | env `APP_VERSION` | `<TAG>` |
| `api` | env `SWAGGER_ENABLED` | `false` |
| `api` | env (add) | `{ "name": "TRUST_PROXY_HOPS", "value": "2" }` |

Leave the `api` container's `DB_USER`/`DB_PASSWORD` alone: they point at `cops/db-app`, which doesn't change.
Don't update the service yet.

---

## Part 3. Internal load balancer behind a CloudFront VPC origin

Today: CloudFront → **internet** → public ALB (2 public IPs) over HTTP. After: CloudFront → **AWS private network**
→ internal ALB with no public IP. The ALB can no longer be reached from the internet at all, and you stop paying
for its 2 public IPv4 addresses (~$0.24/day). VPC origins themselves are free.

A target group can belong to only one load balancer, so the old ALB is deleted first. The API is paused, so this
causes no extra downtime.

**3.1 Two private subnets for the ALB**: **VPC → Subnets → Create subnet**, VPC `cops-vpc`, add two:

| Name | Zone | IPv4 CIDR |
|---|---|---|
| `cops-private-app-1a` | ap-south-1a | `10.20.2.0/24` |
| `cops-private-app-1b` | ap-south-1b | `10.20.3.0/24` |

Then **VPC → Route tables**:
- `cops-rtb-private1-ap-south-1a` → **Subnet associations → Edit** → also tick `cops-private-app-1a` → Save.
- `cops-rtb-private2-ap-south-1b` → same with `cops-private-app-1b`.

These tables only have the `10.20.0.0/16 local` route: no way to or from the internet.

**3.2 Note the origin secret**: **Systems Manager → Parameter Store → `/cops/origin-secret` → Show decrypted value**.
Keep it open; you paste it twice below. Don't paste it anywhere else.

**3.3 Delete the old ALB**: **EC2 → Load balancers → cops-alb → Actions → Delete load balancer** → type `confirm`.

**3.4 Create the internal ALB**: **EC2 → Load balancers → Create load balancer → Application Load Balancer**

| Setting | Value |
|---|---|
| Name | `cops-alb` |
| Scheme | **Internal** |
| IP address type | IPv4 |
| VPC | `cops-vpc` |
| Mappings | ap-south-1a → `cops-private-app-1a`; ap-south-1b → `cops-private-app-1b` |
| Security groups | **`cops-alb` only** (remove `default`) |
| Listener | HTTP : 80 → Forward to `cops-api` (changed in 3.5) |

**Create load balancer**.

**3.5 Same rules as before**: open the new `cops-alb`:
1. **Listeners and rules → HTTP:80 → Manage rules → Add rule**: name `origin-verify` → **Add condition → HTTP header**,
   header name `X-Origin-Verify`, value = the secret → action **Forward to `cops-api`** → priority **10** → Create.
2. **Default rule → Edit**: action **Return fixed response**, code `403`, content type `text/plain`, body `Forbidden` → Save.
3. **Attributes → Edit**: **Drop invalid header fields: On**; Desync mitigation: Defensive → Save.

**3.6 Create the VPC origin**: **CloudFront → VPC origins → Create VPC origin**

| Setting | Value |
|---|---|
| Name | `cops-alb-internal` |
| Origin ARN | the new `cops-alb` |
| Protocol | HTTP only, port 80 |

**Create**. Wait until the status is **Deployed** (can take up to 15 min). CloudFront creates a security group
called **`CloudFront-VPCOrigins-Service-SG`** in `cops-vpc`.

**3.7 Let only CloudFront in**: **EC2 → Security groups → `cops-alb` → Inbound rules → Edit inbound rules**
1. Delete the rule with source `pl-9aa247f3`.
2. **Add rule**: Type **HTTP**, Source **Custom** → `CloudFront-VPCOrigins-Service-SG` → Save.

Outbound stays as it is: TCP 3000 to `cops-api`.

**3.8 Point CloudFront at it**: **CloudFront → Distributions → E2T0M942XOI7LA**
1. **Origins → Create origin**: Origin domain → under **VPC origins** pick `cops-alb-internal`.
   **Add header**: `X-Origin-Verify` = the secret → **Create origin**.
2. **Behaviors → `/api/*` → Edit** → Origin: the new VPC origin → leave the cache and origin request policies as they are → **Save**.
3. **Origins** → select the old `cops-alb-1417270172.ap-south-1.elb.amazonaws.com` → **Delete**.
4. Wait until **Last modified** shows a date instead of **Deploying**.

---

## Part 4. Start and test

1. If RDS is stopped: **RDS → cops-db → Actions → Start**. Wait for **Available**.
2. **ECS → Clusters → cops → Services → cops-api → Update service**: revision **2 (LATEST)**, desired tasks **1**,
   tick **Force new deployment** → **Update**.
3. Watch **Tasks**: `migrate` should stop with exit code 0, then `api` should be **Running / Healthy**.
   **EC2 → Target groups → cops-api → Targets** should show one **healthy** `10.20.x.y:3000`.
   If `migrate` fails, open its logs: **CloudWatch → Log groups → /ecs/cops-api**.
4. Test in a browser:

| URL | Expect |
|---|---|
| `https://d1svwljm7njy45.cloudfront.net/` | The site with the product table |
| `https://d1svwljm7njy45.cloudfront.net/api/health` | `200`, database and redis "up" |
| `https://d1svwljm7njy45.cloudfront.net/api/docs` | `404` (Swagger off) |
| The new ALB's DNS name from your laptop | Doesn't resolve to anything reachable (internal) |

---

## Part 5. Alarms that email you

First check **SNS → Topics → cops-alerts → Subscriptions**: the email must say **Confirmed**.

For each row: **CloudWatch → Alarms → Create alarm → Select metric** → find the metric → **Select metric** →
set statistic, period and condition → **Additional configuration → Missing data treatment: Treat missing data as
good (not breaching)** → **Next** → Notification: **In alarm** → existing topic **cops-alerts** → **Next** → name →
**Create alarm**.

| Name | Where to find the metric | Statistic / period | Condition |
|---|---|---|---|
| `cops-alb-5xx` | ApplicationELB → Per AppELB Metrics → `cops-alb` → `HTTPCode_ELB_5XX_Count` | Sum / 5 min | ≥ 5 |
| `cops-api-5xx` | ApplicationELB → Per AppELB Metrics → `cops-alb` → `HTTPCode_Target_5XX_Count` | Sum / 5 min | ≥ 5 |
| `cops-api-unhealthy` | ApplicationELB → Per AppELB, per TG Metrics → `cops-api` → `UnHealthyHostCount` | Maximum / 1 min | ≥ 1 for 2 of 2 datapoints |
| `cops-db-cpu` | RDS → Per-Database Metrics → `cops-db` → `CPUUtilization` | Average / 5 min | > 80 for 2 of 2 |
| `cops-db-storage` | RDS → Per-Database Metrics → `cops-db` → `FreeStorageSpace` | Minimum / 5 min | < 2147483648 (2 GB) |

10 alarms are free each month, so these cost nothing. The ALB alarms are tied to this load balancer: if it's ever
recreated, edit them to select the new one.

---

## Part 6. WAF rate limit

**WAF & Shield → Web ACLs → region: Global (CloudFront) → `CreatedByCloudFront-7f0a187b` → Rules → Add rules →
Add my own rules and rule groups**

| Setting | Value |
|---|---|
| Rule type | Rule builder |
| Name | `api-rate-limit` |
| Type | **Rate-based rule** |
| Rate limit | `500` |
| Evaluation window | 5 minutes |
| Request aggregation | Source IP address |
| Scope | **Only consider requests that match the criteria in a rule statement** |
| Inspect | URI path → **Starts with string** → `/api/` |
| Action | **Block** |

**Add rule** → keep it as the last rule (priority after the three managed groups) → **Save**.

Test later by running a loop of more than 500 requests to `/api/health` in 5 minutes: you should start getting 403.
A WAF rule costs about $1/month plus request charges.

---

## Part 7. Audit trail

**CloudTrail → Trails → Create trail**

| Setting | Value |
|---|---|
| Trail name | `cops-trail` |
| Storage location | Create new S3 bucket (default name is fine) |
| Log file SSE-KMS encryption | **Untick** (SSE-S3 is free; KMS costs per request) |
| Log file validation | Enabled |
| CloudWatch Logs | Off |
| Events | Management events only, **Read and Write** |

**Create trail**. The first copy of management events is free; the S3 storage is a few cents a month.

**GuardDuty (optional)**: **GuardDuty → Get started → Enable GuardDuty** gives a 30-day free trial. Its
**Usage** page shows the estimated monthly cost before the trial ends; disable it there (**Settings → Suspend**)
if you don't want to keep paying.

---

## Part 8. Optional: 404 instead of 403 for missing files

**S3 → cops-web-714856393373 → Permissions → Bucket policy → Edit**, add a second statement:
```json
{
  "Sid": "AllowCloudFrontList",
  "Effect": "Allow",
  "Principal": { "Service": "cloudfront.amazonaws.com" },
  "Action": "s3:ListBucket",
  "Resource": "arn:aws:s3:::cops-web-714856393373",
  "Condition": {
    "ArnLike": { "AWS:SourceArn": "arn:aws:cloudfront::714856393373:distribution/E2T0M942XOI7LA" }
  }
}
```
Note the resource is the bucket itself (no `/*`). **Save changes**. Missing files now return `404 NoSuchKey`.

---

## After the Console work

- **`scripts/aws-dev.sh stop` / `start` still assume a public ALB** in the task subnets with a DNS-name origin.
  Until the script is updated (internal scheme, private-app subnets, recreate the VPC origin and CloudFront origin),
  use only `pause` and `start`.
- `docs/aws-console-setup.md`, `docs/architecture.md` and `docs/learn/aws-setup-explained.md` still describe the
  public ALB and the 200 GB disk.
