# Deployment guide

Two Terraform stacks:

| Stack | Folder | Contains | Lifetime |
|---|---|---|---|
| **bootstrap** | `infra/bootstrap` | S3 state bucket, ECR repo, GitHub OIDC deploy role | created once, kept (≈ $0) |
| **app** | `infra/app` | VPC, ALB, ECS, RDS, ElastiCache, CloudFront, S3 site, secrets, alarms | `deploy.sh` creates/updates it, `destroy.sh` removes it |

File-by-file explanation: [infrastructure.md](infrastructure.md).

## 0. Tools on your laptop
```bash
aws --version          # AWS CLI v2
docker --version
node --version         # 22+
```
Install Terraform (Ubuntu):
```bash
wget -O- https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor -o /usr/share/keyrings/hashicorp-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/hashicorp.list
sudo apt update && sudo apt install terraform
```

## 1. AWS account (once)
1. Enable MFA on the root user; create an IAM user `cops-admin` with `AdministratorAccess` + MFA and use it.
2. Create an access key for it (type: CLI), then on the laptop:
   ```bash
   aws configure        # region: ap-south-1
   aws sts get-caller-identity
   ```
3. Billing → Free tier: note what your account gets. Set an `alert_email` (step 3) for budget alerts.

## 2. Bootstrap stack (once)
```bash
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars    # set github_repo = "you/cops" if you use GitHub Actions
terraform init
terraform apply
terraform output                                 # note state_bucket, ecr_repository_url, github_deploy_role_arn
cd ../..
```
Its state file (`infra/bootstrap/terraform.tfstate`) stays local and git-ignored. Back it up: it holds the
IDs of the state bucket and ECR repo.

## 3. Deploy the app (first time ≈ 20 min, mostly RDS + CloudFront)
```bash
cp infra/app/terraform.tfvars.example infra/app/terraform.tfvars   # set alert_email
git add -A && git commit -m "..."      # the image is tagged with the commit SHA
./scripts/deploy.sh
```
Terraform prints the plan (~60 resources the first time) and asks `yes`. When finished the script prints
the URL, e.g. `https://d1abc2xyz.cloudfront.net`. Open it: all four rows should say **up**, and PostgreSQL
should show **TLS**. API docs are at `/api/docs`.

If you set `alert_email`, confirm the SNS subscription email, otherwise alarms aren't delivered.

## 4. Everyday deploys
Commit → `./scripts/deploy.sh`. Terraform only changes what's different (usually just the task definition's
image tag). ECS then:
1. starts a new task: `migrate` runs pending migrations, then `api` starts;
2. waits for ALB health checks to pass;
3. drains and stops the old task. No downtime.

If the new version never becomes healthy, the **deployment circuit breaker** rolls back to the previous
task definition and `terraform apply` fails, telling you something is wrong.

## 5. CI/CD with GitHub Actions (optional, recommended)
1. Push the repo to GitHub. In `infra/bootstrap/terraform.tfvars` set `github_repo = "<owner>/<repo>"` and
   `terraform apply` the bootstrap stack again.
2. GitHub → Settings → Secrets and variables → Actions → **Variables** (not secrets, they aren't sensitive):
   - `AWS_DEPLOY_ROLE_ARN` = `terraform -chdir=infra/bootstrap output -raw github_deploy_role_arn`
   - `AWS_REGION` = `ap-south-1`
   - `ALERT_EMAIL` = your email (optional)
3. Settings → Environments → **New environment** `production`. Add yourself as a required reviewer if you want
   a manual approval click before each deploy.
4. From now on: PR → **CI** runs (build, tests, Trivy scan, terraform validate). Merge to main → CI → **Deploy**
   runs `scripts/deploy.sh` with an OIDC role, with no AWS keys stored in GitHub.

## 6. Operating it
```bash
cd infra/app
terraform output                                   # URLs, names, endpoints

aws logs tail /ecs/cops-api --follow               # live logs (JSON); --filter-pattern '{ $.level = "error" }'
aws ecs describe-services --cluster cops --services cops-api \
  --query 'services[0].{running:runningCount,desired:desiredCount,deployments:deployments[].rolloutState}'

# Shell inside a running container (like docker exec). Needs the Session Manager plugin:
# https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html
TASK=$(aws ecs list-tasks --cluster cops --service-name cops-api --query 'taskArns[0]' --output text)
aws ecs execute-command --cluster cops --task "$TASK" --container api --interactive --command "sh"

# Run the migrations again by hand = force a new deployment (each new task runs migrate first)
aws ecs update-service --cluster cops --service cops-api --force-new-deployment
```

### Rollback
ECR tags are immutable git SHAs, so redeploying an older version is just:
```bash
git checkout <old-sha> && ./scripts/deploy.sh && git checkout main
```
⚠️ Migrations are not rolled back automatically. Write them backward-compatible (add columns first, remove
later), so the previous version still works with the new schema.

### Database access from your laptop
The DB has no public access by design. Use ECS Exec into the api container, then
`node -e` with `pg`, or temporarily run a `postgres:16-alpine` task with ECS Exec. Admin credentials:
```bash
aws secretsmanager get-secret-value --secret-id "$(terraform -chdir=infra/app output -raw db_master_secret_arn)" \
  --query SecretString --output text
```

## 7. Save money: destroy between study sessions
```bash
./scripts/destroy.sh      # ~10-15 min. Deletes the app stack INCLUDING the database data.
```
Kept: state bucket and ECR images (cents per month). Next session: `./scripts/deploy.sh` recreates everything.

## 8. Full teardown (end of the course)
```bash
./scripts/destroy.sh
# empty the ECR repo and the versioned state bucket first (both are protected from accidental deletion), then:
cd infra/bootstrap && terraform destroy
```
Finally, delete the IAM access key for `cops-admin` and check Billing the next day.

## Troubleshooting
| Symptom | Likely cause / fix |
|---|---|
| `terraform apply` hangs at `aws_ecs_service.api: Still modifying...` then fails | Tasks never got healthy. `aws logs tail /ecs/cops-api --since 15m`. Check the `migrate/` and `api/` streams |
| `CannotPullContainerError` | Image tag not in ECR, or the task can't reach ECR (public IP / SG egress) |
| `ResourceInitializationError: unable to pull secrets` | Execution role can't read the secret, or no outbound internet |
| Site loads, API calls return 403 | Request hit the ALB without the CloudFront header. Use the CloudFront URL, not the ALB DNS |
| 502/504 from `/api` | No healthy targets. ECS console → service → Events and task stopped reason |
| `FreeTierRestrictionError` on RDS | Lower `db_backup_retention_days` to 1 (default) or check your free-tier plan |
| Old frontend after deploy | Browser cache. index.html is `no-cache` and invalidated, so hard-refresh |
