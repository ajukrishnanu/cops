# The AWS setup, explained step by step

[aws-console-setup.md](../aws-console-setup.md) tells you **what to click**. This note explains **why**: what
each step builds, why each value was chosen, and what breaks if you get it wrong. Read it next to the setup
guide. Short service overviews are in [aws.md](aws.md). The diagram is in [architecture.md](../architecture.md).

## The big picture first

When someone opens the site, the request takes this path. Every step in the setup builds one piece of it:

```
Browser
  │  HTTPS (free *.cloudfront.net certificate)
  ▼
CloudFront ──────────────── /*  ──────►  S3 bucket (React files, private)          step 11, 12
  │  /api/*  + secret header X-Origin-Verify
  ▼
ALB (public subnets, port 80) ── checks the header, else 403                        step 9
  │  port 3000
  ▼
ECS Fargate task (public subnets, public IP, no inbound from internet)              step 7, 8, 10
  ├── migrate container: runs once, then exits
  └── api container (NestJS)
        │ TLS 5432                     │ TLS 6379 + AUTH token
        ▼                              ▼
   RDS PostgreSQL               ElastiCache Valkey          (private "data" subnets)  step 4, 5
        ▲                              ▲
        └──── passwords come from Secrets Manager at task start ────┘                step 3
```

Underneath all of it are the **VPC** (step 1), which gives everything private addresses, and the
**security groups** (step 2), which decide who may talk to whom. Around it are **logs** (step 6) and
**alarms** (step 14).

Three ideas run through every decision. If you understand these, most values explain themselves:

1. **Each layer only trusts the layer in front of it.** The internet can reach only CloudFront.
   Only CloudFront can reach the ALB. Only the ALB can reach the API. Only the API can reach the database
   and the cache. If one layer is broken into, the attacker still isn't "inside" everything.
2. **No secret is ever written into code, images or task definitions.** Secrets live in Secrets Manager,
   and ECS fetches them when a container starts.
3. **Cheap, but shaped like production.** Every choice that would cost real money in a 24/7 company
   (NAT gateway, Multi-AZ database, WAF, replicas) is switched off, but the *structure* is the same, so
   turning them on later is a setting change, not a redesign. [production-vs-study.md](production-vs-study.md)
   lists each trade-off.

**Region `ap-south-1` (Mumbai).** You're in India, so Mumbai is the closest region (lowest latency when you
test) and is one of the cheaper Asian regions. Almost everything in AWS is *regional*: a VPC, a database or a
secret made in Mumbai doesn't exist in Virginia. That's why the guide keeps telling you to check the region
selector: the most common "it disappeared!" moment in AWS is looking at the wrong region. IAM, Billing and
CloudFront are *global*, so they don't have a region.

**The `Project = cops` tag.** Tags are free labels. AWS doesn't care about them, but you will: Tag Editor can
list every resource with `Project=cops` across all regions (perfect for finding leftovers at teardown), and
Cost Explorer can split your bill by tag once you activate it as a cost allocation tag.

---

## Step 0. Account safety

**What:** MFA on the root user, a separate admin user `cops-admin`, CLI access, and a budget.

**Why the root user is dangerous.** The root user (the email you signed up with) can do *everything*,
including closing the account and changing billing, and no policy can restrict it. If its password leaks, the
attacker owns the account. Crypto-miners routinely run up bills of thousands of dollars on leaked
credentials within hours. So: lock root behind MFA and use it almost never.

**Why `cops-admin` with `AdministratorAccess`.** You need full rights to build the stack, but through an
identity that *can* be limited, audited (CloudTrail records "cops-admin did X") and deleted. In a company you
wouldn't give everyone AdministratorAccess (least privilege). For one person learning every service, a
precise policy would be a project of its own, so this is a conscious shortcut.

The options you chose while creating the user:

| Choice | Why |
|---|---|
| **IAM user** instead of Identity Center | Identity Center is the modern best practice (single sign-on, temporary credentials), but it needs AWS Organizations and more setup. For one person, an IAM user with MFA is fine. |
| **Custom password**, no forced reset | You're the only user, so a "change at first login" step protects nothing. |
| **Attach policies directly** instead of a group | Groups matter when many people share permissions. With one user, a group is just one more thing to click. |
| **No permissions boundary** | A boundary caps what a user can ever get, even if someone attaches more policies. It's useful for delegating admin rights, not for a solo admin. |

**MFA on cops-admin.** Same reason as root: a password alone is one leak away from disaster.

**Access key for the CLI.** The Console uses your password and MFA. The CLI (and Docker pushing to ECR) can't
type a password, so it uses an access key (an ID and a secret). These are *long-lived* credentials: anyone
with the file can act as you until you delete the key. Keep the file out of git. You used it for the image
push because CloudShell was blocked during account verification.

**Budget at $15.** A budget doesn't *stop* spending; it only emails you. It's your smoke alarm: if you forget
something running, or a key leaks, you hear about it in days, not at month end.

**IAM access to Billing.** By default even an admin IAM user can't see billing pages. Root has to switch on
"IAM user and role access to Billing information" once. That's why the budget step may say "access denied".

---

## Step 1. VPC and subnets

**What:** your own private network in AWS: `10.20.0.0/16`, split into 2 public and 2 private subnets in two
Availability Zones, with no NAT gateway.

### What a VPC is
A VPC (Virtual Private Cloud) is an isolated network in which you choose the IP address range. Resources in
it get private IPs (`10.20.x.x`) and can talk to each other. Nothing from the internet gets in unless you
build a path (an internet gateway plus a route plus a security group rule).

### The values
| Value | Why |
|---|---|
| **`10.20.0.0/16`** | A private range (RFC 1918: `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16` are never used on the public internet). `/16` gives 65,536 addresses, far more than needed, but VPC size can't easily grow later, so start generous. `10.20` instead of the common `10.0` avoids clashes if you ever connect this VPC to another network (VPN, peering), since overlapping ranges can't be connected. |
| **2 Availability Zones** (1a, 1b) | An AZ is one or more separate data centres. AWS requires an ALB to span at least 2 AZs, and an RDS subnet group needs subnets in 2 AZs, even for a single instance. It also means that if you ever turn on Multi-AZ, the subnets already exist. |
| **Public subnets** `10.20.0.0/24`, `10.20.1.0/24` | "Public" means the subnet's route table has `0.0.0.0/0 → internet gateway`. The ALB and the ECS tasks live here. `/24` = 256 addresses each (AWS reserves 5). |
| **Private subnets** `10.20.10.0/24`, `10.20.11.0/24` (renamed `cops-data-1a/1b`) | No route to the internet at all. RDS and Valkey live here, so they're unreachable from outside *by construction*, not just by firewall. The gap from `.1` to `.10` leaves room to add more public subnets later without breaking the pattern. |
| **NAT gateway: None** | A NAT gateway lets private resources reach the internet (outbound only). It costs about $32/month plus data charges, which is more than everything else here combined. Without it, the ECS tasks need public subnets and a public IP to reach ECR, Secrets Manager and CloudWatch (explained in step 10). RDS and Valkey never need the internet, so they're fine without it. |
| **VPC endpoints: None** | Endpoints are the other way to reach AWS services privately. They're also billed hourly per AZ, so they're skipped for cost. |
| **DNS hostnames and resolution on** | RDS and ElastiCache give you *names* (`cops-db.xxxx.rds.amazonaws.com`), not fixed IPs. Without VPC DNS, those names wouldn't resolve inside the VPC. |

**Optional hardening: empty the default security group.** Every VPC has a "default" SG that allows
everything between its members. If a resource is ever created with it by accident, it gets unintended access.
Emptying its rules makes that mistake harmless.

---

## Step 2. Security groups (the chain)

**What:** four firewalls, one per layer, each allowing traffic only from the layer in front.

### How security groups work
- A security group is a firewall attached to a network interface (an ALB, a task, a database).
- It's **stateful**: if a request is allowed in, the reply is automatically allowed out, and the other way
  around. You only write rules for who *starts* a connection.
- Rules can only **allow**, never deny. Anything not allowed is dropped.
- A rule's source can be **another security group** instead of an IP. "Allow from `cops-api`" means "from
  anything that has the `cops-api` group attached", whatever its IP. Fargate tasks get a new IP every time
  they start, so IP-based rules would break constantly. SG references keep working.

### The chain
| Group | Inbound | Why |
|---|---|---|
| `cops-alb` | HTTP 80 from prefix list `com.amazonaws.global.cloudfront.origin-facing` | A prefix list is a named set of IP ranges that AWS maintains. This one holds the IPs CloudFront uses to call origins. So only CloudFront servers can even open a connection to the ALB. It counts as roughly 55 rules toward the 60-rule limit of a group, so keep that group simple. |
| `cops-alb` outbound | only TCP 3000 to `cops-api` | The default "allow all outbound" was removed: the ALB has no reason to talk to anything except the API tasks. Least privilege applies outbound too. |
| `cops-api` | TCP 3000 from `cops-alb` | Even though the tasks have public IPs, nothing on the internet can connect to them. Only the ALB can. |
| `cops-api` outbound | all, to `0.0.0.0/0` | The task must reach ECR (pull the image), Secrets Manager, CloudWatch Logs (all public AWS endpoints over HTTPS), plus RDS and Valkey. You could narrow it to 443 + 5432 + 6379, but "all outbound" is the usual choice and much less fragile. |
| `cops-db` | PostgreSQL 5432 from `cops-api` | Only the API tasks (including the migrate container, which is in the same task) can reach Postgres. You can't connect from your laptop: that's on purpose. |
| `cops-cache` | TCP 6379 from `cops-api` | Same idea for Valkey. |

**Why create all four empty first.** A rule can only point at a group that already exists, and `cops-alb`
and `cops-api` point at each other. So you create all the boxes first, then draw the arrows.

**Descriptions.** The group description is required and can't be edited later. Rule descriptions are
optional but tell future-you *why* a hole exists, which matters when you audit rules months later.

---

## Step 3. Secrets Manager

**What:** three random values, two of them stored as secrets.

| Value | Stored where | What it protects |
|---|---|---|
| `ORIGIN_SECRET` (40 hex chars) | your notes, the ALB rule, the CloudFront header (and SSM `/cops/origin-secret` once you run `aws-dev.sh stop`) | proves a request came through *your* CloudFront (see step 9) |
| `DB_APP_PASSWORD` | secret `cops/db-app` (JSON: `username`, `password`) | the API's own database login |
| `CACHE_TOKEN` | secret `cops/cache-auth-token` (plain text) | the Valkey AUTH password |

**Why `openssl rand -hex`.** It's cryptographically random, and hex uses only `0-9a-f`, so the value never
contains `@`, `/`, `:` or quotes that would need escaping in a connection string or break a config file.
20 bytes = 160 bits of randomness, which can't be guessed.

**Why key/value JSON for the DB secret and plain text for the cache.** ECS can pick one key out of a JSON
secret (`ARN:username::`), so one secret gives both the user and the password. The cache only needs one
value, so plain text is simpler: the whole secret becomes `REDIS_PASSWORD`.

**Why not create the RDS master password here.** RDS can manage its own master password in Secrets
Manager and rotate it automatically every 7 days. A password nobody typed, that changes weekly, is better
than one you invented. The cost is that you never "know" the master password, which is fine because only the
migrate container uses it.

**Cost:** $0.40 per secret per month. That's the only reason the origin secret isn't a secret too: it lives
in the ALB rule and the CloudFront config anyway.

---

## Step 4. RDS PostgreSQL

**What:** a managed Postgres 16 database. AWS handles the server, OS patches, backups and the disk. You
just connect.

### Subnet group
A DB subnet group tells RDS which subnets it may use. You gave it only the **private** `cops-data` subnets in
both AZs: the database can never be placed where the internet could route to it.

### Parameter group `cops-postgres16`
A parameter group is RDS's version of `postgresql.conf`. The default group can't be edited, so you make your
own:
- **`rds.force_ssl = 1`**: the server refuses any connection that isn't TLS-encrypted. The app connects with
  `DB_SSL=true`, verifies the server's certificate against the RDS CA bundle baked into the image
  (`rejectUnauthorized: true` in `db.config.ts`), and so can't be fooled by a fake server.
- **`log_min_duration_statement = 500`**: every query slower than 500 ms gets logged (and exported to
  CloudWatch). That's your first tool for finding slow queries in Part 2.
- **Family `postgres16`**: a parameter group belongs to one major version. That's why you picked 16.x and
  not 17: a 17 database can't use a `postgres16` group.

### The database settings
| Setting | Why |
|---|---|
| **PostgreSQL 16, latest minor (16.16)** | Matches local `postgres:16-alpine` in docker-compose, so local and production behave the same. Minor versions (16.x) are bug and security fixes and always safe to take. Major versions (17) can change behaviour and need testing. |
| **Free tier / Dev-Test template** | Templates only pre-fill the form. Free tier limits you to choices covered by free credits. |
| **Single-AZ** | Multi-AZ keeps a standby copy in the other AZ and fails over in about a minute if the primary dies. It doubles the cost. For study, a short outage is acceptable. |
| **`cops-db`**, master user **`cops_admin`** | The identifier becomes part of the endpoint. `cops_admin` is deliberately not `postgres`: default names are what attackers try first. |
| **Managed in Secrets Manager** | Automatic rotation, as explained in step 3. |
| **`db.t4g.micro`** | The smallest instance: 2 vCPU (burstable) and 1 GB RAM, ARM (Graviton, cheaper per hour). "Burstable" means it earns CPU credits while idle and spends them under load. Perfect for a mostly idle study DB. |
| **gp3, 20 GiB, autoscaling off** | gp3 is the current general-purpose SSD (cheaper and faster baseline than gp2). 20 GB is the minimum. Storage autoscaling is off so a runaway bug can't quietly grow the disk and the bill. Instead, an alarm warns you when free space is low (step 14). |
| **Network type IPv4** | The VPC has no IPv6 range, so dual-stack isn't possible. |
| **Public access: No** | RDS gets no public IP. Combined with the private subnets and `cops-db` SG, that's three separate locks. |
| **SG `cops-db` only, remove `default`** | If `default` stayed attached, anything else using `default` could reach the DB. |
| **Certificate authority default (rds-ca-rsa2048-g1)** | The app's CA bundle must contain the CA that signed the server certificate. The default one is in the bundle. |
| **Initial database name `cops`** | RDS creates only the `postgres` database unless you name one. The app connects to `DB_NAME=cops`, so without this the migrate container fails with "database cops does not exist". It's the easiest box to miss. |
| **Database Insights Standard, Enhanced Monitoring off** | Advanced insights and Enhanced Monitoring cost extra. The free 7-day Performance Insights is optional. |
| **Automated backups, 1 day; copy tags to snapshots** | Daily snapshot plus transaction logs: you can restore to any second within the last day (point-in-time recovery). One day is the minimum that keeps this feature. Copying tags means the backups are also tagged `Project=cops` and show up at teardown. |
| **Encryption at rest on** | The disk and backups are encrypted with a KMS key. It's free, invisible to the app, and something every audit asks for. |
| **Log export: PostgreSQL log** | Sends Postgres's own log (including those slow queries) to CloudWatch. |
| **Auto minor version upgrade on** | Security patches arrive during the maintenance window. |
| **Deletion protection off** | In production you'd turn it on. Here it would just add a step at every teardown. |

### Two database users (least privilege)
- **`cops_admin`** (master) is used only by the `migrate` container. It can create and drop tables.
- **`cops_app`** is used by the running API. On every deploy, the migrate container creates or updates this
  role from the `cops/db-app` secret and grants it only `SELECT, INSERT, UPDATE, DELETE` (see
  `backend/libs/common/src/database/migrate-runner.ts`).

If the API had an SQL injection bug, the attacker could read or change rows, but couldn't `DROP TABLE` or
create new tables. The study exercise "connect as cops_app and try DROP TABLE" shows this.

### Values you copied
- **Endpoint**: the DNS name the API connects to. It stays the same if the underlying server is replaced.
- **Master credentials ARN** (`rds!db-…`): so ECS can inject the master user and password into migrate.

---

## Step 5. ElastiCache Valkey

**What:** a managed in-memory key-value store. The API uses it as a cache and for things that must be very
fast (in Parts 2–3, for example rate limits or reservations).

**Why Valkey and not Redis.** In 2024 Redis changed to a non-open-source license. The Linux Foundation forked
the last open version as **Valkey**. It speaks exactly the same protocol, so the app's Redis client
(`ioredis`) works unchanged. On ElastiCache, Valkey is cheaper than Redis OSS for the same node. Locally you
run `valkey/valkey:8-alpine`, so again local equals production.

| Setting | Why |
|---|---|
| **Subnet group: the two data subnets** | Same as RDS: the cache lives where the internet can't route. |
| **Design your own cache → node-based**, not Serverless | Serverless bills per GB stored plus per request unit, with a minimum. That's convenient but less predictable. A node is one fixed hourly price, and it teaches the classic model (node type, replicas, failover). |
| **Cluster mode disabled** | Cluster mode splits data across many shards. That's needed only for very large datasets or write loads. Disabled means one shard, a single endpoint and a simpler client. |
| **Engine 8.x, parameter group `default.valkey8`** | Latest stable major at setup time. The default parameter group is fine: you're not tuning memory policies yet. The `.cluster.on` variant would be for cluster mode. |
| **Node type**: planned `cache.t4g.micro`, **ended up `cache.t3.micro`** | The smallest nodes (about 0.5 GB RAM). On your first try, AWS answered "*ap-south-1a AZ does not have sufficient capacity*": an AZ can temporarily run out of a particular instance type. `t3` (Intel) instead of `t4g` (ARM) solved it. The app can't tell the difference: it just talks the protocol over TCP. Lesson: cloud capacity isn't infinite, and the fix is usually another AZ or another instance family. |
| **0 replicas, Multi-AZ off, auto-failover off** | A replica in the other AZ would take over if the primary dies, at double the cost. If this node dies, the cache is empty for a while: annoying, not data loss, because Postgres holds the real data. |
| **AZ placement: no preference** (or `1a` in your setup) | With one node, its AZ doesn't matter for availability. |
| **Encryption at rest** | Free, invisible, ticks the audit box. |
| **Encryption in transit (mode required)** | Traffic between the API and Valkey is TLS. This is also **required for AUTH**: ElastiCache won't let you set a password without TLS, because a password sent in clear text could be sniffed. That's why the task sets `REDIS_TLS=true`, and the troubleshooting table says "Redis down → check REDIS_TLS". |
| **AUTH default user, token = `CACHE_TOKEN`** | Without AUTH, anything that reaches port 6379 can read and wipe the cache. The SG already blocks others; AUTH is a second lock (defence in depth). |
| **Automatic backups off** | Cache data can be rebuilt from Postgres. Backups would cost storage for nothing. |
| **Logs off, no SNS topic** | Slow logs and engine logs to CloudWatch cost money. Alerts are handled centrally in step 14. |
| **Network type IPv4** | Same reason as RDS. |

**Primary endpoint without `:6379`.** The app takes host and port separately (`REDIS_HOST`, `REDIS_PORT`).
Putting `:6379` in the host makes the DNS lookup fail.

---

## Step 6. CloudWatch log group

**What:** a place for the containers' output, `/ecs/cops-api`, kept for 2 weeks.

- Containers write logs to stdout. ECS's `awslogs` driver ships every line to this group, in one stream per
  container (`api/…`, `migrate/…`).
- **Why create it by hand.** The task definition refers to it by name. If it doesn't exist, tasks fail to
  start.
- **Why 2 weeks.** The default is *never expire*, so you'd pay for every line forever (about $0.03 per GB-month,
  which adds up silently). Two weeks covers "what happened last week?".
- **Why `LOG_FORMAT=json`.** Each line is a JSON object (`level`, `message`, `context`, request id). CloudWatch
  Logs Insights can then filter like a database: `filter level = "error"`. Plain text can't be queried that
  way. Locally you use `text` because it's easier to read in a terminal.

---

## Step 7. ECR and the API image

**What:** a private Docker registry, and your API image pushed into it.

| Setting | Why |
|---|---|
| **Private repository `cops-api`** | Fargate pulls the image from here, using the execution role (step 8). Private means nobody else can download your code. |
| **Tag immutability: Immutable** | Once `cops-api:5f8853c6ca3d` exists, it can never be overwritten. A tag then always means exactly one build. Rollback ("deploy the previous tag") is reliable, and nobody can secretly replace a running version. That's also why pushing the same tag twice fails. |
| **Scan on push (registry-level basic scanning)** | Each image is checked against known vulnerabilities (CVEs) in OS packages. Basic scanning is free. The per-repository setting is deprecated, which is why you set it under Private registry → Scanning. |
| **Lifecycle rule: keep 15 images** | Every deploy adds an image. Without a rule, storage grows forever. 15 is plenty of rollback history. |

**The image tag is the git commit (`git rev-parse --short=12 HEAD`).** From a running task you can tell
exactly which code it runs, and the API logs it at startup: `listening on :3000 (version 5f8853c6ca3d)`.
That's why you have to commit first: the tag should describe the code in the image. Your first try failed
with `invalid tag ...cops-api:` because the commands ran outside the repo, so git returned nothing.

**`--platform linux/amd64`.** The task definition says `cpuArchitecture: X86_64`. An image built on an ARM
machine (Apple Silicon Mac) without this flag would crash on Fargate with `exec format error`. Your laptop is
x86 already, so the flag just makes it explicit.

**`--build-arg APP_VERSION`.** Bakes the version into the image, so the health endpoint and logs can report it.

**Why the image is built on a laptop.** The Console can't build images. CloudShell could, but it was blocked
while your account was being verified. In a real team, CI would do it (see [ci-cd.md](ci-cd.md)).

---

## Step 8. IAM roles for ECS

**What:** two roles. This is the part people most often mix up.

| Role | Who uses it | When | Permissions |
|---|---|---|---|
| **`cops-ecs-execution`** | the ECS **agent** (AWS's machinery) | *before and around* your code: starting the task | pull the image from ECR, write logs to CloudWatch (`AmazonECSTaskExecutionRolePolicy`), and read the secrets (inline policy `read-cops-secrets`) |
| **`cops-api-task`** | **your code** inside the container | while it runs | only the `ssmmessages:*` actions that ECS Exec needs to open a shell |

**Why two roles.** Separation of duties. Your application code never gets the right to read secrets or
pull images. It receives the secret *values* as environment variables, but couldn't, for example, read
`cops/db-app`'s history or other secrets. If the app were hacked, the attacker would get only the task role's
almost-empty permissions.

**Trusted entity: Elastic Container Service Task.** A role has two parts: *who may assume it* (trust policy)
and *what it may do* (permission policies). "ECS Task" creates the trust policy `ecs-tasks.amazonaws.com`, so
only ECS tasks can use these roles. The other options (plain "Elastic Container Service", "EC2 Role for ECS")
trust different principals and wouldn't work for Fargate.

**The inline secrets policy, line by line:**
- `secretsmanager:GetSecretValue`: read a secret's value, nothing else (not list, not change, not delete).
- `secret:cops/*`: your two secrets. The `*` matters because AWS adds a random 6-character suffix to every
  secret ARN (`cops/db-app-t0Hb04`).
- `secret:rds!db-*`: the RDS-managed master secret, whose name you don't control.

**Why the task role has no AWS permissions yet.** The API doesn't call any AWS service today. When it does
(say, S3 uploads in a later part), you'd add exactly that permission here, not to the execution role.

---

## Step 9. Target group and load balancer

### Target group `cops-api`
A target group is the list of places the ALB may send traffic to, plus the health check that decides which
of them are healthy.

| Setting | Why |
|---|---|
| **Target type IP addresses** | Fargate tasks use `awsvpc` networking: each task gets its own network interface and IP. ECS registers those IPs. The "Instances" type is for EC2 servers. |
| **HTTP / 3000** | The NestJS app listens on 3000 (`PORT=3000`). |
| **Health check `/api/health/live`** | The *liveness* endpoint answers 200 as long as the Node process can serve HTTP. It deliberately does **not** check Postgres or Valkey. If it did, a short database blip would make every task "unhealthy" at once, the ALB would remove them all, and ECS would restart them all: a small problem becomes a total outage. The full `/api/health` (with DB and cache) is for people and dashboards. [nodejs-backend.md](nodejs-backend.md) covers liveness vs readiness. |
| **healthy 2, unhealthy 3, interval 15 s, timeout 5 s** | A new task needs 2 good checks (about 30 s) before it gets traffic. A sick task is removed after 3 failed checks (about 45 s). This is a balance between "react fast" and "don't panic over one slow response". |
| **Success code 200** | Only a real OK counts. |
| **Register no targets** | ECS adds and removes task IPs itself as tasks start and stop. |
| **Deregistration delay 30 s** | When a task is being removed, the ALB stops sending *new* requests but lets in-flight ones finish for up to 30 s (connection draining). The default 300 s would make every deploy wait 5 minutes. 30 s matches the container's `stopTimeout` of 30 s. |

### Application Load Balancer `cops-alb`
| Setting | Why |
|---|---|
| **Internet-facing, IPv4** | CloudFront reaches it over the public internet, so it needs a public DNS name. |
| **Both public subnets** | ALBs need at least 2 AZs. It runs a node in each subnet. |
| **SG `cops-alb` only** | Only CloudFront IPs may connect (step 2). |
| **Listener HTTP:80** | CloudFront handles HTTPS with browsers. Between CloudFront and the ALB, this setup uses plain HTTP, because HTTPS on the ALB needs a certificate for a domain you own. **Trade-off:** the CloudFront → ALB hop is unencrypted. With a real domain, you'd add an ACM certificate, an HTTPS:443 listener, and set CloudFront to "HTTPS only". [production-vs-study.md](production-vs-study.md) lists this. |

### Locking the ALB to *your* CloudFront
- **Default action: fixed 403 "Forbidden".** Anything that doesn't match a rule is refused by the ALB itself
  and never reaches the API.
- **Rule priority 10: header `X-Origin-Verify` = `ORIGIN_SECRET` → forward to `cops-api`.** Only requests
  carrying the secret get through. CloudFront adds this header to every request it sends to the ALB.

**Why the header when the SG already allows only CloudFront?** The prefix list contains the IPs of *all*
CloudFront, the whole service. Anyone can create their own CloudFront distribution pointing at your ALB's DNS
name, and their requests would come from those same IPs. The SG can't tell your distribution from theirs.
The secret header can. Together they mean "from CloudFront *and* from my distribution". Attackers going
around CloudFront would also skip anything you add there later (WAF, rate limits, caching).

**Priority vs weight.** Priority (10) is the order in which rules are checked: lower first, and the default
action last. Weight (1) is only about splitting traffic between *several* target groups, for example 90/10
for a canary release. With one target group, weight doesn't matter.

**Drop invalid header fields on.** Headers with illegal characters are dropped. This defends against HTTP
request smuggling and header-injection tricks that exploit differences in how proxies and apps parse headers.

---

## Step 10. ECS cluster, task definition and service

### The three ECS concepts
- **Cluster** `cops`: a namespace for services. With Fargate there are no servers in it to manage.
- **Task definition** `cops-api`: the recipe. Which image, how much CPU and memory, environment, secrets,
  logging, health check. Every change creates a new numbered *revision* (`cops-api:1`, `:2`…), and old revisions
  are kept. That's what makes rollback a one-click change.
- **Service** `cops-api`: the manager. "Always keep N copies of this recipe running, register them with the
  ALB, replace any that die, roll out new revisions safely."

**Fargate** means AWS runs the containers on machines you never see. You don't patch servers or pick instance
types. **Container Insights off** because it adds paid metrics. The standard CPU and memory metrics are
free.

### The task definition, field by field
| Field | Why |
|---|---|
| `requiresCompatibilities: FARGATE`, `networkMode: awsvpc` | Fargate requires awsvpc: every task gets its own network interface, IP and security group. That's how `cops-api` SG rules apply to each task. |
| `cpu: 256`, `memory: 512` | The smallest Fargate size: 0.25 vCPU, 0.5 GB. Enough for a Node API. Local compose sets the same 512 MB limit, so memory problems show up locally first. |
| `runtimePlatform X86_64` | Must match the image architecture (step 7). |
| `executionRoleArn`, `taskRoleArn` | The two roles from step 8. |
| `volumes: tmp, ssm-lib, ssm-log` | Empty scratch volumes. Needed because the root filesystem is read-only (below). |

**Two containers in one task:**
- **`migrate`** (`essential: false`, command `node dist/libs/migrate.js`). It runs database migrations and
  seeds, creates or updates the `cops_app` role, then exits with 0 (success) or 1 (failure). "Not essential"
  means its exit doesn't stop the task. It's *supposed* to exit. It takes a **Postgres advisory lock** first,
  so if 3 tasks start at once, only one migrates and the others wait, then find nothing to do.
- **`api`** (`essential: true`), with `dependsOn: migrate SUCCESS`. The API only starts once migrate exited
  with 0. A deploy can never run new code against an old schema. If a migration fails, the API never starts,
  the task fails, and the circuit breaker (below) rolls back.

**Why not run migrations when the API boots?** Several API tasks would race each other, and a slow migration
would make health checks fail. A separate init container that runs before the API is cleaner, and locally
`docker-compose.yml` mirrors it with `service_completed_successfully`.

**Environment vs secrets:**
- `environment`: plain values that are fine to see in the console (host names, ports, flags).
- `secrets`: `valueFrom` an ARN. ECS fetches the value at task start using the execution role and sets it as
  an environment variable *inside* the container only. It never appears in the task definition, in the console
  or in `describe-tasks`. `ARN:username::` selects one key from a JSON secret.
- migrate gets the **master** user (`DB_USER/DB_PASSWORD` from `rds!db-…`) plus `APP_DB_USER/APP_DB_PASSWORD`
  so it can create the app role. api gets **only** `cops_app`. That's least privilege again.
- Because secrets are read at start, after changing a secret you **force a new deployment** so new tasks pick
  it up.

**Hardening:**
| Field | Why |
|---|---|
| `readonlyRootFilesystem: true` | Nothing can write into the container's filesystem. If an attacker gets code execution, they can't drop tools or modify the app's files. Only `/tmp` and the ECS Exec folders (mounted volumes) are writable. |
| `linuxParameters.initProcessEnabled: true` | Adds a tiny init process as PID 1. Node isn't designed to be PID 1: it doesn't reap zombie processes and may not handle signals correctly. ECS Exec also needs it. Locally, compose's `init: true` does the same. |
| `stopTimeout: 30` | On stop, ECS sends SIGTERM, waits up to 30 s for graceful shutdown (finish requests, close DB connections), then SIGKILL. Matches the ALB's 30 s deregistration delay. |

**Container health check** (`node dist/healthcheck.js`, every 15 s, 3 retries, 30 s start period). ECS itself
checks the container, separate from the ALB check. A small Node script is used instead of `curl` so the
image doesn't need curl installed: fewer packages, fewer vulnerabilities. `startPeriod` gives the app 30 s to
boot before failures count.

**Pool size `DB_POOL_MAX=5`.** Each task keeps up to 5 Postgres connections. `db.t4g.micro` allows only about
80. With autoscaling max 3, that's at most 15 plus migrate, with plenty of headroom. Too large a pool times
too many tasks is a classic way to exhaust database connections.

**`SWAGGER_ENABLED=true`.** API docs at `/api/docs`. Fine for study. Production would usually turn it off.

### The service
| Setting | Why |
|---|---|
| **Capacity provider FARGATE, weight 1** | Regular Fargate. FARGATE_SPOT is about 70% cheaper but AWS can reclaim the task with 2 minutes' notice. You could mix them (base on FARGATE, extra on SPOT). |
| **Desired tasks 1** | One copy is enough for study. Production would run at least 2, in different AZs, so one failure doesn't take the site down. |
| **Rolling update, min healthy 100%, max 200%** | During a deploy, ECS may run up to 2× the desired count, and never fewer than 100% healthy. So it starts the new task *first*, waits until it's healthy in the ALB, then drains and stops the old one. Zero downtime. |
| **Circuit breaker with rollback** | If new tasks keep failing to become healthy, ECS gives up and automatically goes back to the last working revision. A bad deploy repairs itself instead of crash-looping forever. |
| **Health check grace period 90 s** | For the first 90 s, failing ALB health checks are ignored. The task needs time: pull the image, run migrate, boot Nest. Without a grace period, ECS might kill a task that was just slow to start. |
| **VPC, public subnets, SG `cops-api`, public IP on** | No NAT gateway means a task in a private subnet couldn't reach ECR, Secrets Manager or CloudWatch, and would fail with `CannotPullContainerError` or `unable to pull secrets`. A public IP gives it a way out. It's still safe: the `cops-api` SG accepts inbound only from the ALB. Each public IPv4 costs about $0.005 an hour. |
| **Load balancing: existing ALB, container `api 3000`, listener 80, target group `cops-api`** | This connection makes ECS register every new task's IP in the target group and remove it on stop. |
| **Auto scaling min 1, max 3, CPU target 60%** | Target tracking works like a thermostat: if average CPU stays above 60%, add tasks; if it's well below, remove them. 60% leaves headroom for spikes while new tasks start. Max 3 caps both the bill and DB connections. |
| **Scale-out cooldown 60 s, scale-in 180 s** | Add capacity quickly when busy, remove it slowly. Removing too fast causes flapping (up, down, up). Being under-capacity hurts users; being over-capacity only costs a little money. |
| **ECS Exec on** | Lets you open a shell in a running container (`aws ecs execute-command`), like `docker exec`. It's the only way to poke at the database, since nothing is reachable from outside. |

The two `TargetTracking-…-AlarmHigh/Low` alarms in CloudWatch were created by auto scaling itself. Don't
delete them; they're how scaling knows when to act.

---

## Step 11. Frontend bucket (S3)

**What:** a private S3 bucket holding the built React files. CloudFront serves them.

| Setting | Why |
|---|---|
| **Name `cops-web-<ACCOUNT_ID>`** | Bucket names are global across *all* AWS accounts. Adding your account ID makes the name unique and recognisable. |
| **ACLs disabled (bucket owner enforced)** | ACLs are an old, per-object permission system that's easy to get wrong. With them off, only the bucket policy decides access. |
| **Block all public access on** | The bucket is never public. Only CloudFront may read it (step 12). Many data leaks were caused by public buckets, which is why this is now the AWS default. |
| **SSE-S3 encryption** | Objects are encrypted at rest, free, nothing to manage. |
| **Versioning off** | The source of truth is git, and old builds can be rebuilt. Versioning would keep every replaced file and cost storage. |

**Why not S3 static website hosting?** The website endpoint is HTTP only and requires a *public* bucket.
CloudFront with OAC gives HTTPS, caching worldwide and a private bucket.

**Upload the contents of `dist/`, not the folder.** CloudFront asks for `/index.html`. If the file is at
`dist/index.html` inside the bucket, you get `AccessDenied` (S3 says "denied" rather than "not found" for
missing objects when the reader can't list the bucket).

**The two cache headers are the core idea of frontend caching:**
- **`assets/*` → `public, max-age=31536000, immutable`.** Vite names files after their content hash
  (`index-3f9a1c.js`). If the content changes, the *name* changes. So a given name never changes, and
  browsers and CloudFront may keep it for a year without asking again.
- **`index.html` → `no-cache`.** This doesn't mean "don't store". It means "check with the server before each
  use". `index.html` is the one file whose name never changes, and it points at the current hashed assets. If
  it were cached for a year, users would never see a new release.

This pair gives instant updates and maximum caching at the same time.

---

## Step 12. CloudFront

**What:** AWS's CDN: about 600 edge locations worldwide that serve your site close to the user, terminate
HTTPS, and are the single front door for both the website and the API. (Currently blocked until your account
verification finishes.)

### The SPA rewrite function `cops-spa-rewrite`
React Router handles URLs like `/orders/42` *in the browser*. There's no file `orders/42` in S3. If a user
reloads that page or opens a link to it, S3 would answer 403 or 404. The function runs at the edge for every
request: **if the path has no `.` (no file extension), serve `/index.html`**. React then loads and shows the
right page. Real files (`/assets/app.js`, `/favicon.ico`) have a dot and pass through unchanged.

The alternative, a "custom error response 403 → /index.html", also works, but it applies to the *whole*
distribution, including `/api`, so real API errors would come back as the React page. The function only runs
on the S3 behavior. CloudFront Functions are very cheap (2 million free invocations a month).
`cloudfront-js-2.0` is the newer runtime. You **publish** because the distribution uses the LIVE stage, not
the development copy you edit.

### Distribution settings
| Setting | Why |
|---|---|
| **Name, no Route 53 domain** | You don't own a domain. The free `dxxxx.cloudfront.net` name already has a valid HTTPS certificate. With a domain you'd add an ACM certificate and an alias. |
| **Origin: the S3 bucket (REST endpoint), not the website endpoint** | Only the REST endpoint supports OAC, which keeps the bucket private. |
| **Origin access control (OAC)** | CloudFront signs its requests to S3. The bucket policy allows reads only from `cloudfront.amazonaws.com` *for this distribution's ARN*. Nobody can read the bucket directly, not even another CloudFront distribution. OAC replaces the older OAI. |
| **Redirect HTTP to HTTPS** | Users typing `http://` are sent to HTTPS. Nothing is ever served unencrypted to browsers. |
| **GET, HEAD only (S3 behavior)** | Static files are only read. Allowing POST/PUT/DELETE to S3 makes no sense. |
| **Cache policy CachingOptimized** | Caches according to the files' own `Cache-Control` headers, ignores cookies and query strings (static files don't vary by them), and compresses with gzip/brotli. |
| **Response headers policy SecurityHeadersPolicy** | Adds browser security headers to every response: `Strict-Transport-Security` (always use HTTPS), `X-Content-Type-Options: nosniff`, `X-Frame-Options` (no embedding in other sites, against clickjacking), `Referrer-Policy`, `X-XSS-Protection`. Free security points in any audit. |
| **WAF: do not enable** | A web application firewall blocks common attacks and bots, but has a monthly base fee plus per-rule charges. Production would enable it. (The Free flat-rate plan includes basic WAF, which is fine.) |
| **Price class: NA, Europe, Asia, Middle East, Africa** | Excludes the most expensive edges (South America, Australia). India is included, so your own latency is unaffected. |
| **HTTP/2 and HTTP/3, IPv6 on** | Faster page loads (multiplexing; QUIC on HTTP/3). No cost, no downside. |
| **Default root object `index.html`** | A request for `/` serves `index.html`. The function already rewrites `/` (it has no dot), so this is a safety net: the home page still works if the function is ever detached or changed. |

### The second origin and `/api/*` behavior
| Setting | Why |
|---|---|
| **Origin = ALB DNS, HTTP only, port 80** | The ALB has no certificate (no domain), so CloudFront talks HTTP to it. See the trade-off in step 9. |
| **Custom header `X-Origin-Verify` = `ORIGIN_SECRET`** | CloudFront adds it to every request to the ALB. Browsers never see it. This is what the ALB rule checks. |
| **Path pattern `/api/*`** | CloudFront checks behaviors in order, most specific first, and the default (`*`) last. `/api/products` matches this one and goes to the ALB. Everything else goes to S3. If this behavior is missing, `/api` calls return the React page. |
| **All methods (GET … DELETE)** | An API needs POST, PUT, PATCH and DELETE. OPTIONS is for CORS preflight (not needed here, but harmless). |
| **Cache policy CachingDisabled** | API responses are dynamic and per-user. Caching them could show one user's data to another. Caching is something you'd opt into later for specific public GET endpoints. |
| **Origin request policy AllViewerExceptHostHeader** | Forwards everything the browser sent (headers, cookies, query strings) so the API sees the real request, *except* `Host`, which is replaced with the ALB's own name. Origins expect their own host name. |

**Why one distribution for both.** The browser loads the page from `dxxxx.cloudfront.net` and calls
`dxxxx.cloudfront.net/api/...`: the same origin. Browsers block cross-origin calls unless the server sends CORS
headers. Same-origin means **no CORS configuration at all**, which removes a whole class of bugs. That's also
why the frontend can use relative URLs like `/api/products` and needs no API address at build time.

---

## Step 13. Check it

Each check proves one layer:

| Check | Proves |
|---|---|
| Open the CloudFront URL, the page loads | CloudFront → S3 path, OAC and bucket policy, the default root object |
| The health card shows API, PostgreSQL (TLS) and Valkey **up** | CloudFront → ALB (header accepted) → task → RDS over TLS and Valkey with AUTH. Every link in the chain. |
| `/api/docs` shows Swagger | The `/api/*` behavior and the API routing |
| Reload on a deep link | The SPA rewrite function |
| `http://<ALB_DNS>/api/health` **times out** | The `cops-alb` SG admits only CloudFront IPs. A timeout (dropped packets) instead of 403 shows the SG blocked you before the ALB even saw the request. |

If something fails, the troubleshooting table in [deployment.md](../deployment.md) maps each symptom to
its layer. The first place to look is always **ECS → service → Events** and the `migrate/…` log stream.

---

## Step 14. Alerts

**What:** an SNS email topic and five CloudWatch alarms. Things break at night. Alarms mean you find out from
an email, not from users.

**SNS (Simple Notification Service)** is a publish/subscribe channel. Alarms publish to the topic `cops-alerts`,
and the topic delivers to every subscriber (your email; later Slack or a phone). You **must confirm** the
subscription email, or AWS delivers nothing. That's anti-spam: nobody can subscribe your address without you.

| Alarm | What it catches | Why that threshold |
|---|---|---|
| `cops-api-5xx` (> 10 in 5 min) | the API returning server errors (bugs, DB down) | A single 5xx happens. Ten in five minutes is a pattern. |
| `cops-api-unhealthy-targets` (> 0 for 3 min) | tasks failing ALB health checks | Must persist 3 minutes so normal deploys (a task briefly unhealthy while starting) don't page you. |
| `cops-api-cpu-high` (> 85% for 5 min) | tasks overloaded, even after scaling | Auto scaling targets 60%. Above 85% for 5 minutes means scaling is at max or not keeping up. |
| `cops-db-cpu-high` (> 80% for 10 min) | slow queries, missing indexes, too much load | A burstable DB running hot for long will run out of CPU credits and become very slow. |
| `cops-db-storage-low` (< 2 GiB free) | disk filling up | Storage autoscaling is off on purpose, so this alarm is the safety net. 2 GiB of 20 leaves time to react. A full disk stops the database. |

Statistics matter: **Sum** for counts (errors), **Max** for "any unhealthy", **Average** for CPU, **Minimum**
for free space (the worst moment in the period).

The two ALB alarms are tied to the *current* ALB. If you `aws-dev.sh stop` and `start`, the ALB is recreated
and those alarms need recreating too.

---

## What it costs, and the pause script

About $2 a day with everything running (see [architecture.md §6](../architecture.md)). The biggest items are
the ALB, RDS, the cache and the Fargate task. RDS and ECS can be paused. The ALB and the cache can only be
deleted and recreated, which is what [scripts/aws-dev.sh](../../scripts/aws-dev.sh) automates
(`status`, `pause`, `stop`, `start`). Teardown order and reasons are in [deployment.md §5](../deployment.md).

## Interview-style questions to test yourself
1. Why do the Fargate tasks need a public IP, and why is that still safe?
2. The ALB already only allows CloudFront IPs. Why also check a secret header?
3. What's the difference between the execution role and the task role? Which one reads secrets?
4. Why does the ALB health check use `/api/health/live` and not `/api/health`?
5. Why is `index.html` uploaded with `no-cache` but `assets/` with a one-year cache?
6. What happens, step by step, when you deploy a new task definition revision? What if the new code crashes?
7. Why does the API use `cops_app` instead of the master user? What can't `cops_app` do?
8. Why does ElastiCache require encryption in transit when you use an AUTH token?
9. Your cache creation failed with "insufficient capacity". What are your options?
10. What would you change to make this "full production"? (Multi-AZ, 2+ tasks, NAT or VPC endpoints, HTTPS to
    the ALB with a domain, WAF, deletion protection, longer backups, CI/CD with OIDC.)
