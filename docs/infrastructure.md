# Infrastructure as code: what each Terraform file creates

All AWS resources are defined in `infra/`. Nothing is created by hand.

## infra/bootstrap (long-lived)
| Resource | Why |
|---|---|
| `aws_s3_bucket.tfstate` (+ versioning, encryption, public access block, HTTPS-only policy) | Remote state for the app stack. Versioning lets you recover a broken state file |
| `aws_ecr_repository.api` (immutable tags, scan on push) + lifecycle policy (keep 15) | Images live outside the app stack, so `destroy` doesn't delete them |
| `aws_iam_openid_connect_provider.github` + `aws_iam_role.github_deploy` (optional) | GitHub Actions gets short-lived AWS credentials, only for `main` of your repo |

## infra/app (create / destroy freely)
| File | Resources | Key decisions |
|---|---|---|
| `versions.tf` | Terraform + provider versions, S3 backend, `default_tags` | Tags on everything → cost reports per project |
| `variables.tf` | All knobs with safe defaults | Production switches documented in `terraform.tfvars.example` |
| `main.tf` | Account/AZ lookups, ECR repo lookup, image URL | Two AZs |
| `network.tf` | VPC, IGW, 2 public + 2 data subnets, route tables, locked default SG | Data subnets have **no** internet route; no NAT gateway (cost) |
| `security_groups.tf` | ALB, API, DB, cache SGs + rules | Chain of SG-to-SG references; ALB only from the CloudFront prefix list |
| `alb.tf` | ALB, target group (`ip` type), listener with 403 default, header-match rule | Secret header = only *our* CloudFront distribution gets through |
| `ecs.tf` | Cluster, log group, execution + task roles, task definition (migrate + api), service, autoscaling | Init-container migrations; read-only root FS; circuit-breaker rollback; `wait_for_steady_state`; CPU target tracking 1-3 tasks |
| `rds.tf` | Subnet group, parameter group (`force_ssl`, slow-query log), instance, app-user secret | RDS-managed master password (auto-rotated); separate least-privilege app user |
| `cache.tf` | Valkey replication group, subnet group, AUTH token secret | TLS in transit, encryption at rest |
| `frontend.tf` | Private S3 bucket, OAC, bucket policy, CloudFront function (SPA routing), distribution with 2 origins | `/api/*` uncached to ALB, everything else cached from S3; managed security-headers policy |
| `monitoring.tf` | SNS topic + email, 5 CloudWatch alarms, monthly budget | Only created when `alert_email` is set |
| `outputs.tf` | URL, IDs, endpoints | Used by `scripts/deploy.sh` |

## Secrets map
| Secret | Created by | Read by | Rotation |
|---|---|---|---|
| RDS master (`rds!db-…`) | RDS (`manage_master_user_password`) | `migrate` container only | automatic, every 7 days, by RDS |
| `cops/db-app` `{username,password}` | Terraform `random_password` | `migrate` (to create/update the role) and `api` | change it by `terraform apply -replace=random_password.db_app` + deploy |
| `cops/cache-auth-token` | Terraform `random_password` | `migrate`, `api` | same pattern |

Terraform state contains the generated passwords. That's why the state bucket is encrypted, private,
HTTPS-only and versioned. Treat state as a secret.

## Useful Terraform commands
```bash
terraform -chdir=infra/app plan -var api_image_tag=$(git rev-parse --short=12 HEAD)   # preview only
terraform -chdir=infra/app state list                                                  # what Terraform manages
terraform -chdir=infra/app state show aws_ecs_service.api
terraform -chdir=infra/app output -json
terraform fmt -recursive infra && terraform -chdir=infra/app validate
```
(`deploy.sh` runs `init` with the S3 backend settings; for manual commands, first run
`terraform -chdir=infra/app init -backend-config=backend.hcl`, see `backend.hcl.example`.)
