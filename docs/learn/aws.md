# AWS: study notes

> ✅ = used in COPS · 📘 = good to know (production / next steps)

**COPS today uses:** IAM (users, roles, OIDC) · VPC (2 AZs, public + isolated data subnets, SG chain) ·
ECS Fargate · ALB · CloudFront + S3 · RDS PostgreSQL · ElastiCache Valkey · Secrets Manager · ECR ·
CloudWatch Logs/alarms · SNS · Budgets. The first version (EC2 + Elastic IP + SSM Parameter Store) is in
`archive-ec2-single-server/`. How each is wired: `docs/infrastructure.md`.

## 1. Global structure
- **Region** (`ap-south-1`) = a geographic area with 3+ **Availability Zones** (AZs: separate data centres with
  separate power and network). Most resources are regional; IAM, Route 53, CloudFront and Billing are global.
- **High availability** = spread across ≥2 AZs (Multi-AZ RDS, ALB across subnets in 2 AZs).
- Pick the region by latency to users, price, service availability and data-residency law.
- **Shared responsibility:** AWS secures the cloud (hardware, hypervisor); you secure what's *in* it (OS
  patches on EC2, security groups, IAM, data).

## 2. IAM: identity and access ✅
- **Root user**: the email that owns the account. MFA on it, then never use it day to day ✅.
- **IAM users**: long-lived credentials (password, access keys). OK for study ✅; in companies use
  📘 **IAM Identity Center (SSO)** with short-lived credentials.
- **Roles** ✅: identities that are *assumed* and hand out **temporary** credentials. EC2 gets them through the
  **instance profile** via the metadata service, so there are no keys on disk. Same idea: ECS task roles, Lambda roles.
- **Policies**: JSON `Effect / Action / Resource / Condition`. Managed (AWS or customer) or inline ✅.
  Evaluation: explicit **Deny** wins > explicit Allow > default deny.
- **Least privilege** ✅: `cops-read-params` allows only `ssm:GetParameter*` on `parameter/cops/*`.
- 📘 Resource-based policies (S3 bucket policy, KMS key policy), permission boundaries, SCPs (Organizations),
  IAM Access Analyzer.
- Debug "AccessDenied": read the message for action and resource; `aws sts get-caller-identity` shows who you are.

## 3. Networking: VPC ✅
- **VPC**: your private network (CIDR, e.g. `10.0.0.0/16`). Every region has a **default VPC** ✅ with public
  subnets in each AZ.
- **Subnet**: a slice of the VPC in **one AZ**. "Public" just means its route table has `0.0.0.0/0 → Internet
  Gateway`. "Private" means no route to the IGW.
- **Internet Gateway (IGW)**: lets public subnets reach and be reached from the internet.
- **NAT Gateway** 📘: lets *private* subnets make outbound calls (pull images, call APIs) without being
  reachable. ~$32/mo + data; that's why COPS skips it. Alternatives: VPC endpoints, NAT instance.
- **Route tables**: which destination goes where.
- **Security Groups** ✅: *stateful* firewall per network interface (instance, RDS, ALB). Allow rules only.
  Return traffic is automatic. Can reference other SGs ✅ (`5432 from cops-ec2-sg`).
- **NACLs** 📘: *stateless* subnet-level rules, allow and deny, numbered order. Usually left at default.
- **VPC Endpoints** 📘: private access to S3/DynamoDB (gateway, free) or other services (interface, paid)
  without the internet.
- 📘 VPC peering, Transit Gateway, VPN, Direct Connect, Flow Logs.
- **Production layout:** public subnets (ALB, NAT) → private app subnets (ECS/EC2) → isolated DB subnets,
  each across 2–3 AZs.

## 4. Compute
- **EC2** (archived first version): virtual machines. Family/size: `t3.micro` = burstable (CPU credits), 2 vCPU, 1 GB. `t4g` = ARM
  Graviton (cheaper, needs arm64 images). `m` general, `c` compute, `r` memory.
  - **AMI** = image to boot from (Amazon Linux 2023 ✅). **User data** ✅ = script run on first boot (cloud-init).
  - **EBS** = network disk (gp3 ✅). Root volume deleted on terminate by default. **Snapshots** back up to S3.
  - **Instance metadata (IMDS)** at `169.254.169.254`. **IMDSv2** ✅ requires a session token, which blocks
    SSRF attacks from stealing role credentials.
  - **Stop** (keeps disk, no compute charge) vs **Terminate** (gone).
  - Pricing: On-Demand ✅ · Savings Plans/Reserved (1–3 yr commitment, ~40–70% off) · Spot (up to 90% off,
    can be interrupted).
- **Elastic IP** (archived first version): a static public IPv4. All public IPv4 addresses are billed (~$3.6/mo) unless covered by
  the free tier.
- 📘 **Auto Scaling Group**: keeps N instances from a launch template, scales on metrics, replaces unhealthy ones.
- ✅ **ECS** (Elastic Container Service): *task definition* (containers, CPU/mem, env, secrets, logging),
  *service* (keep N tasks running, roll deployments, register with the ALB). Launch type **Fargate**
  (serverless) or EC2. The best next step for COPS.
- 📘 **EKS** (managed Kubernetes, $73/mo control plane) · **Lambda** (functions, pay per ms) ·
  **App Runner** / **Elastic Beanstalk** / **Lightsail** (simplified PaaS/VPS).

## 5. Load balancing and edge 📘
- **ALB** ✅ (layer 7 HTTP): path/host routing, health checks, TLS termination with **ACM** certificates (free),
  spreads traffic across AZs. ~$16+/mo. **NLB** = layer 4 TCP/UDP, static IPs.
- **CloudFront** ✅ (with S3 + OAC, `/api/*` routed to the ALB): CDN, caches at edge locations. Use with S3 for the React build (OAC so the bucket stays private).
- **Route 53**: DNS, domains, health-checked routing (latency, failover, weighted).
- **WAF**: rules against SQLi/XSS/bots on CloudFront/ALB. **Shield**: DDoS protection.

## 6. Databases
- **RDS** ✅: managed Postgres/MySQL/MariaDB/Oracle/SQL Server. AWS handles backups, patching, monitoring and
  failover. You choose the instance class, storage, **Multi-AZ** (synchronous standby, automatic failover,
  2× cost), and **read replicas** (async, for scaling reads).
  - **Parameter groups** = postgresql.conf settings. **Subnet group** = which subnets it can live in.
  - Endpoint is a DNS name ✅. Never hard-code IPs; they change on failover.
  - **Public access: No** ✅; **encryption at rest** ✅ (KMS); TLS in transit ✅.
  - Automated backups + PITR ✅; manual snapshots persist after deletion.
- 📘 **Aurora**: AWS's Postgres/MySQL-compatible engine, with shared storage across 3 AZs, fast failover, up to
  15 replicas, and Aurora Serverless v2. Pricier minimum.
- 📘 **RDS Proxy**: managed connection pooling. **DynamoDB**: NoSQL key-value, serverless.
  **ElastiCache**: managed Redis/Valkey/Memcached.

## 7. Containers and artifacts
- **ECR** ✅: private registry; auth through IAM; scan on push ✅; lifecycle policies ✅; replication.

## 8. Config and secrets ✅
- **SSM Parameter Store** (archived first version): hierarchical key/values (`/cops/DB_HOST`); `SecureString` is KMS-encrypted.
  Standard tier is free. 📘 SSM also provides **Session Manager** (shell without SSH/port 22), Run Command
  and Patch Manager.
- ✅ **Secrets Manager**: $0.40/secret/mo, **automatic rotation** (e.g. RDS passwords), cross-account sharing.
- **KMS**: manages encryption keys (AWS-managed `aws/ssm`, `aws/rds` ✅, or your own CMKs).

## 9. Messaging 📘
- **SQS**: queues. Standard = at-least-once, best-effort order. **FIFO** = ordered per message group,
  deduplication. Dead-letter queues for poison messages. Fits COPS order processing.
- **SNS**: pub/sub fan-out. **EventBridge**: event bus with rules and schedules.

## 10. Storage 📘
- **S3**: object storage (static sites, backups, logs). Storage classes, lifecycle rules, versioning, Block
  Public Access (keep it on), bucket policies.
- **EBS** ✅ (block, single AZ, attached to one instance) vs **EFS** (shared NFS across instances).

## 11. Observability
- **CloudWatch Metrics** ✅ (EC2 CPU, RDS connections/CPU/free storage come for free). **Alarms** → SNS email.
- ✅ **CloudWatch Logs** (`awslogs` Docker log driver or agent), Logs Insights queries, Container Insights,
  **X-Ray**/OpenTelemetry tracing.
- 📘 **CloudTrail**: audit log of every API call in the account (who did what). On by default for 90 days.

## 12. Cost management ✅
- **Budgets** ✅ (alerts), **Cost Explorer** (where the money goes), **Free tier** page ✅, Cost Anomaly
  Detection, **tags** (`project=cops`) to group costs.
- Common traps: NAT Gateway, idle Elastic IPs and public IPv4s, forgotten RDS snapshots, EBS volumes left
  after experiments, data transfer out, CloudWatch Logs retention "never expire", Multi-AZ left on.

## 13. Infrastructure as Code 📘 (do this after Part 1)
- **Terraform** (multi-cloud, HCL, state file), **AWS CDK** (TypeScript → CloudFormation),
  **CloudFormation** (YAML/JSON, native), Pulumi.
- Benefits: repeatable, reviewable in PRs, `destroy` cleans everything up, no click-drift.
- Good exercise: rewrite `aws-console-setup.md` as Terraform and compare.

## 14. CI/CD 📘
GitHub Actions: on push → test → build image → push to ECR (OIDC role, no stored keys) → deploy
(`aws ecs update-service --force-new-deployment` or SSH/SSM to EC2). Also AWS CodePipeline/CodeBuild.

## 15. Well-Architected Framework 📘 (six pillars, useful for justifying decisions)
Operational excellence · Security · Reliability · Performance efficiency · Cost optimisation · Sustainability.

## 16. CLI cheat sheet
```bash
aws configure / aws configure sso         aws sts get-caller-identity
aws ec2 describe-instances --output table aws ec2 start-instances --instance-ids i-...
aws rds describe-db-instances             aws rds stop-db-instance --db-instance-identifier cops-db
aws ecr describe-repositories             aws ecr describe-images --repository-name cops-api
aws ssm get-parameters-by-path --path /cops/ --with-decryption
aws ssm start-session --target i-...      # needs the Session Manager plugin
aws logs tail /aws/... --follow
--query 'JMESPath'  --output table|json|text  --region  --profile
```

## 17. Interview-style questions
1. Security group vs NACL? · 2. Public vs private subnet: what actually makes it public?
3. Why use an IAM role instead of access keys on EC2? · 4. Multi-AZ vs read replica?
5. How would you make COPS highly available? · 6. ECS vs EKS vs EC2? · 7. Parameter Store vs Secrets Manager?
8. How do private instances reach the internet? · 9. What is IMDSv2 and why does it matter?
10. How do you keep an AWS bill under control?
