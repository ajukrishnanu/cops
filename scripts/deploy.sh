#!/usr/bin/env bash
# Build, push and deploy COPS to AWS. Used by you (laptop) and by GitHub Actions (deploy.yml).
#
#   ./scripts/deploy.sh                 # interactive: terraform shows the plan and asks "yes"
#   AUTO_APPROVE=1 ./scripts/deploy.sh  # non-interactive (CI)
#
# Steps:
#   1. build the API image tagged with the git SHA, push to ECR (skipped if that tag already exists)
#   2. terraform apply with that tag -> ECS rolling deploy (migrate init container runs first);
#      apply waits until the new tasks are healthy, the circuit breaker rolls back if they never are
#   3. build the React app
#   4. upload it to S3 (hashed assets cached 1 year, index.html never cached)
#   5. invalidate index.html in CloudFront and smoke-test /api/health
#
# Needs: aws cli (credentials for the account), docker, terraform >= 1.10, node/npm, git.
set -euo pipefail

export AWS_REGION="${AWS_REGION:-ap-south-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
PROJECT="${PROJECT:-cops}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

for cmd in aws docker terraform npm git curl; do
  command -v "$cmd" >/dev/null || { echo "missing required command: $cmd" >&2; exit 1; }
done

# Images are tagged with the commit they were built from, so uncommitted changes would be mislabelled.
if [[ -n "$(git status --porcelain)" && -z "${ALLOW_DIRTY:-}" ]]; then
  echo "Uncommitted changes. Commit first, or run with ALLOW_DIRTY=1 (the image tag gets a -dirty suffix)." >&2
  exit 1
fi
TAG="${IMAGE_TAG:-$(git rev-parse --short=12 HEAD)}"
[[ -n "$(git status --porcelain)" ]] && TAG="${TAG}-dirty-$(date +%s)"

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
REPO="${REGISTRY}/${PROJECT}-api"
STATE_BUCKET="${TF_STATE_BUCKET:-${PROJECT}-tfstate-${ACCOUNT_ID}}"
TF=(terraform -chdir=infra/app)

step "1/5 API image ${REPO}:${TAG}"
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
if aws ecr describe-images --repository-name "${PROJECT}-api" --image-ids "imageTag=${TAG}" >/dev/null 2>&1; then
  echo "tag already in ECR (tags are immutable), skipping build"
else
  # Fargate tasks run on x86_64; --platform makes this work from an ARM laptop too.
  docker build --platform linux/amd64 --build-arg "APP_VERSION=${TAG}" -t "${REPO}:${TAG}" backend
  docker push "${REPO}:${TAG}"
fi

step "2/5 terraform apply (state: s3://${STATE_BUCKET})"
"${TF[@]}" init -input=false -reconfigure \
  -backend-config="bucket=${STATE_BUCKET}" \
  -backend-config="key=${PROJECT}/app.tfstate" \
  -backend-config="region=${AWS_REGION}" \
  -backend-config="encrypt=true" \
  -backend-config="use_lockfile=true" >/dev/null
APPLY_ARGS=(-input=false -var "api_image_tag=${TAG}" -var "aws_region=${AWS_REGION}")
[[ -n "${AUTO_APPROVE:-}" ]] && APPLY_ARGS+=(-auto-approve)
"${TF[@]}" apply "${APPLY_ARGS[@]}"

step "3/5 build frontend"
(cd frontend && npm ci --no-audit --no-fund && npm run build)

step "4/5 upload frontend to S3"
BUCKET="$("${TF[@]}" output -raw web_bucket)"
# Hashed file names (index-3f2a1b.js) never change content -> cache for a year.
aws s3 sync frontend/dist/assets "s3://${BUCKET}/assets" --cache-control "public,max-age=31536000,immutable"
# Everything else (favicon etc.) short cache; index.html must always be re-checked.
aws s3 sync frontend/dist "s3://${BUCKET}" --exclude "assets/*" --exclude "index.html" --cache-control "public,max-age=300"
aws s3 cp frontend/dist/index.html "s3://${BUCKET}/index.html" --cache-control "no-cache"

step "5/5 CloudFront invalidation + smoke test"
DIST_ID="$("${TF[@]}" output -raw cloudfront_distribution_id)"
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/" "/index.html" --query 'Invalidation.Id' --output text
URL="$("${TF[@]}" output -raw app_url)"
for i in {1..10}; do
  if curl -fsS "${URL}/api/health" >/dev/null 2>&1; then break; fi
  sleep 6
done
curl -sS "${URL}/api/health"; echo
printf '\n\033[1;32mDeployed %s -> %s\033[0m\n' "$TAG" "$URL"
