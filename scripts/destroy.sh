#!/usr/bin/env bash
# Delete the whole app stack (VPC, ALB, ECS, RDS, ElastiCache, CloudFront, S3 site, secrets, alarms)
# so it stops costing money. The bootstrap stack (state bucket + ECR images) is kept, so the next
# ./scripts/deploy.sh recreates everything in ~20 minutes.
#
# ⚠️ The database is deleted WITHOUT a final snapshot (study setting in rds.tf). All data is lost.
set -euo pipefail

export AWS_REGION="${AWS_REGION:-ap-south-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
PROJECT="${PROJECT:-cops}"
cd "$(dirname "$0")/.."

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
STATE_BUCKET="${TF_STATE_BUCKET:-${PROJECT}-tfstate-${ACCOUNT_ID}}"

terraform -chdir=infra/app init -input=false -reconfigure \
  -backend-config="bucket=${STATE_BUCKET}" \
  -backend-config="key=${PROJECT}/app.tfstate" \
  -backend-config="region=${AWS_REGION}" \
  -backend-config="encrypt=true" \
  -backend-config="use_lockfile=true" >/dev/null

# The image tag doesn't matter for destroy, but the variable is required.
terraform -chdir=infra/app destroy -input=false -var "api_image_tag=unused" -var "aws_region=${AWS_REGION}"
