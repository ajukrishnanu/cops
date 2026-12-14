# AWS console setup (by hand)

Follow these in order. Each step says **what** to click and **why**. Use the same region for everything
(this guide uses **ap-south-1, Mumbai**; pick the one closest to you and keep it).
Names used throughout: `cops-*`. Write down every value marked 📝; you'll need it later.

> Screenshot each finished screen for the demo (`docs/screenshots/`).

---

## 0. Account safety (do this first)
1. **Root user MFA:** sign in as root → top-right name → *Security credentials* → *Assign MFA device*.
2. **Admin IAM user for daily work:** IAM → Users → *Create user* `cops-admin`, enable console access,
   attach `AdministratorAccess`, then add MFA. From now on, sign in as this user, not root.
   *(Production: IAM Identity Center/SSO with least-privilege permission sets.)*
3. **CLI access keys for the laptop:** IAM → Users → `cops-admin` → *Security credentials* → *Create access key*
   → "Command Line Interface". Then on the laptop:
   ```bash
   aws configure          # paste key id + secret, region ap-south-1, output json
   aws sts get-caller-identity
   ```
   Never commit or share these keys. Delete them at the end of the course.
4. **Budget alarm:** Billing and Cost Management → *Budgets* → *Create budget* → template **Zero spend budget**
   (alerts on the first cent) *and/or* a monthly cost budget of **$5** with email alerts at 80% and 100%.
5. Billing → *Free tier*: note which free tier your account has.

## 1. EC2 key pair (for SSH)
EC2 → *Key pairs* → *Create key pair*: name `cops-key`, type ED25519, format `.pem`. The browser downloads it.
```bash
mv ~/Downloads/cops-key.pem ~/.ssh/ && chmod 400 ~/.ssh/cops-key.pem
```

## 2. Security groups (virtual firewalls)
EC2 → *Security groups* → *Create security group*, VPC = default VPC.

**`cops-ec2-sg`** (the app server)
| Type | Port | Source | Why |
|---|---|---|---|
| HTTP | 80 | 0.0.0.0/0 (and ::/0) | public website |
| SSH | 22 | **My IP** | admin access only from your current IP |
Outbound: leave "All traffic" (needed to pull images and reach RDS/SSM).

**`cops-rds-sg`** (the database)
| Type | Port | Source | Why |
|---|---|---|---|
| PostgreSQL | 5432 | **Custom → `cops-ec2-sg`** | only instances in the app SG can connect |

Referencing a security group instead of an IP means any instance you add to `cops-ec2-sg` later gets DB
access automatically, and nothing else does.

## 3. ECR repositories (private Docker registry)
ECR → *Private registry → Repositories* → *Create repository*:
- `cops-web` and `cops-api`, tag mutability *Mutable*, **Scan on push: on**.
- For each repo → *Lifecycle policy* → rule: "Image count more than **5** → expire" (stays under 500 MB free).
📝 Registry URI: `<account-id>.dkr.ecr.ap-south-1.amazonaws.com`

## 4. RDS PostgreSQL
RDS → *Create database*:
| Setting | Value | Why |
|---|---|---|
| Creation method | Standard create | see every option |
| Engine | PostgreSQL **16.x** | matches local `postgres:16-alpine` |
| Template | **Free tier** | limits choices to free ones |
| DB instance identifier | `cops-db` | |
| Master username | `postgres` | admin only; the app gets its own user (step 9) |
| Credentials management | **Self managed**, strong password 📝 | "Managed in Secrets Manager" costs $0.40/mo |
| Instance class | **db.t4g.micro** (or db.t3.micro) | free-tier class |
| Storage | gp3 / gp2, **20 GiB**, *uncheck* storage autoscaling | free tier = 20 GB; avoid surprise growth |
| Availability | Single-AZ | Multi-AZ doubles cost (production: on) |
| Compute resource | *Don't connect to an EC2* | we wire SGs ourselves |
| VPC | default; DB subnet group: create new / default | |
| **Public access** | **No** | DB unreachable from the internet |
| VPC security group | choose existing **`cops-rds-sg`**, remove `default` | |
| Database authentication | Password | (production: also IAM DB auth) |
| Additional config → Initial database name | **`cops`** | otherwise no DB is created |
| Backup retention | 1–7 days | automated snapshots |
| Encryption | enabled (default KMS key) | encryption at rest |
| Performance Insights / Enhanced monitoring | off | keep it free |
| Deletion protection | off for study | (production: on) |

Creation takes ~10 minutes. 📝 **Endpoint** (Connectivity & security tab), e.g.
`cops-db.abc123xyz.ap-south-1.rds.amazonaws.com`.

## 5. Secrets in SSM Parameter Store
Systems Manager → *Parameter Store* → *Create parameter* (Standard tier, free):
| Name | Type | Value |
|---|---|---|
| `/cops/DB_HOST` | String | RDS endpoint 📝 |
| `/cops/DB_NAME` | String | `cops` |
| `/cops/DB_USER` | String | `cops_app` |
| `/cops/DB_PASSWORD` | **SecureString** (KMS key `alias/aws/ssm`) | a new strong password for `cops_app` 📝 |

## 6. IAM role for the EC2 instance
IAM → *Roles* → *Create role* → Trusted entity **AWS service → EC2**.
Attach managed policies:
- `AmazonEC2ContainerRegistryReadOnly`: pull images from ECR
- `AmazonSSMManagedInstanceCore`: allows SSM Session Manager (browser shell without port 22)

Name it `cops-ec2-role`. Then open the role → *Add permissions → Create inline policy* → JSON:
```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ssm:GetParametersByPath", "ssm:GetParameter", "ssm:GetParameters"],
    "Resource": [
      "arn:aws:ssm:ap-south-1:<ACCOUNT_ID>:parameter/cops",
      "arn:aws:ssm:ap-south-1:<ACCOUNT_ID>:parameter/cops/*"
    ]
  }]
}
```
Name it `cops-read-params`. This is **least privilege**: the server can read only `/cops/*` and pull images,
nothing else. (Decrypting SecureStrings with the AWS-managed `aws/ssm` key needs no extra KMS permission.)

## 7. Launch the EC2 instance
EC2 → *Launch instance*:
| Setting | Value |
|---|---|
| Name | `cops-app` |
| AMI | **Amazon Linux 2023** (64-bit **x86**) |
| Instance type | **t3.micro** (or t2.micro, whichever says "Free tier eligible") |
| Key pair | `cops-key` |
| Network | default VPC, any public subnet, **Auto-assign public IP: Enable** |
| Security group | existing **`cops-ec2-sg`** |
| Storage | 20 GiB gp3 (free tier allows 30) |
| Advanced → IAM instance profile | **`cops-ec2-role`** |
| Advanced → Metadata version | **V2 only (token required)** |
| Advanced → User data | paste the whole of `scripts/ec2-bootstrap.sh` |

Wait for "2/2 checks passed", then ~2 more minutes for the user-data script to finish.

## 8. Elastic IP (stable public address)
EC2 → *Elastic IPs* → *Allocate* → select it → *Actions → Associate* → instance `cops-app`.
📝 Elastic IP. It stays the same across stop/start. Release it when you finish the course, because an
unattached EIP is billed.

Check the bootstrap:
```bash
ssh -i ~/.ssh/cops-key.pem ec2-user@<ELASTIC_IP>
docker --version && docker compose version && free -h      # swap should show 1.0Gi
sudo tail -n 5 /var/log/cloud-init-output.log
```

## 9. Create the application DB user (least privilege)
On the EC2 instance (psql runs from a throwaway container, so nothing is installed):
```bash
docker run --rm -it postgres:16-alpine \
  psql "host=<RDS_ENDPOINT> port=5432 dbname=cops user=postgres sslmode=require"
```
```sql
CREATE ROLE cops_app LOGIN PASSWORD '<same password as /cops/DB_PASSWORD>';
GRANT CONNECT ON DATABASE cops TO cops_app;
GRANT USAGE, CREATE ON SCHEMA public TO cops_app;   -- CREATE needed so the app can run migrations (Part 2)
\du
\q
```
*(Production: a separate migration user owns the schema; the runtime user only gets SELECT/INSERT/UPDATE/DELETE.)*

## 10. Deploy
Continue with **[deployment.md](deployment.md)**.

---
### What you should have now
`cops-key` · `cops-ec2-sg` · `cops-rds-sg` · ECR `cops-web`, `cops-api` · RDS `cops-db` ·
SSM `/cops/*` (4 params) · IAM role `cops-ec2-role` · EC2 `cops-app` · Elastic IP · Budget alarm.
