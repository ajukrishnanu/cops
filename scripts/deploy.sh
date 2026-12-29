#!/usr/bin/env bash
# Ship a new version to AWS: the same steps as docs/deployment.md §1 and §2, without the Console clicks.
#
#   scripts/deploy.sh api      build the API image, push it to ECR, roll it out on ECS
#   scripts/deploy.sh web      build the React app, upload it to S3, invalidate CloudFront
#   scripts/deploy.sh all      api first, then web (a new UI may need the new API)
#
# api:
#   1. tag = current commit (git rev-parse --short=12 HEAD); refuses to run with uncommitted backend changes,
#      because the tag must describe the code inside the image
#   2. docker build + push to ECR (skipped if that tag is already in ECR: tags are immutable)
#   3. copies the service's current task definition, swaps the image tag and APP_VERSION, registers it
#   4. update-service -> ECS rolling deploy (migrate container, then api, health checks, old task drained)
#   5. waits until the service is stable and checks the circuit breaker didn't roll back
# web:
#   1. npm ci && npm run build
#   2. uploads assets/ (cached 1 year), then the other files, then index.html last (no-cache), so
#      index.html never points at files that aren't uploaded yet. Old assets are kept for open tabs.
#   3. invalidates /index.html and / on the distribution whose origin is the cops-web bucket
#
# Needs: aws CLI v2 (logged in as cops-admin), jq, docker (api), node + npm (web).
set -euo pipefail

REGION=ap-south-1
CLUSTER=cops
SERVICE=cops-api
REPO=cops-api

export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION AWS_PAGER=""

TMP=$(mktemp -d)
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT

log()  { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || die "run this inside the cops git repository"
cd "$ROOT"

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text) || die "AWS CLI not logged in"
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
BUCKET=cops-web-$ACCOUNT_ID
command -v jq >/dev/null || die "jq is required"

# ---------- api ----------
deploy_api() {
  command -v docker >/dev/null || die "docker is required"
  [[ -z $(git status --porcelain -- backend) ]] \
    || die "backend/ has uncommitted changes. Commit them first: the image tag is the commit hash."

  local tag image cur new_td
  tag=$(git rev-parse --short=12 HEAD)
  image=$REGISTRY/$REPO:$tag

  log "API image $REPO:$tag"
  if aws ecr describe-images --repository-name "$REPO" --image-ids imageTag="$tag" >/dev/null 2>&1; then
    info "already in ECR, skipping build and push"
  else
    aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
    docker build --platform linux/amd64 --build-arg APP_VERSION="$tag" -t "$image" backend
    docker push "$image"
    info "pushed $image"
  fi

  log "Task definition"
  cur=$(aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" \
    --query 'services[0].taskDefinition' --output text)
  [[ $cur == arn:* ]] || die "ECS service $CLUSTER/$SERVICE not found"
  aws ecs describe-task-definition --task-definition "$cur" --query taskDefinition --output json >"$TMP/td.json"
  # Keep only the fields register-task-definition accepts; swap the image and APP_VERSION in every container
  # that runs the cops-api image (migrate and api).
  IMAGE=$image TAG=$tag PREFIX="$REGISTRY/$REPO:" jq '
      with_entries(select(.key as $k | ["family","taskRoleArn","executionRoleArn","networkMode","containerDefinitions",
        "volumes","placementConstraints","requiresCompatibilities","cpu","memory","runtimePlatform","pidMode",
        "ipcMode","proxyConfiguration","ephemeralStorage"] | index($k)))
      | .containerDefinitions |= map(
          if (.image | startswith(env.PREFIX)) then
            .image = env.IMAGE
            | if .environment then .environment |= map(if .name == "APP_VERSION" then .value = env.TAG else . end) else . end
          else . end)' "$TMP/td.json" >"$TMP/td-new.json"
  if cmp -s <(jq -S .containerDefinitions "$TMP/td-new.json") \
            <(jq -S .containerDefinitions "$TMP/td.json"); then
    info "service already runs $tag (${cur##*/}), nothing to roll out"
    return
  fi
  new_td=$(aws ecs register-task-definition --cli-input-json "file://$TMP/td-new.json" \
    --query taskDefinition.taskDefinitionArn --output text)
  info "${cur##*/} -> ${new_td##*/}"

  log "Rolling deploy (migrate -> api -> health checks -> old task drained, ~3-5 min)"
  aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --task-definition "$new_td" >/dev/null
  aws ecs wait services-stable --cluster "$CLUSTER" --services "$SERVICE" \
    || die "service did not become stable. Check ECS -> $SERVICE -> Events and: aws logs tail /ecs/cops-api"
  # After a circuit-breaker rollback the service is "stable" again, but on the old revision.
  [[ $(aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" \
        --query 'services[0].taskDefinition' --output text) == "$new_td" ]] \
    || die "the circuit breaker rolled back to the previous revision. Read the migrate/ and api/ log streams:
  aws logs tail /ecs/cops-api --since 15m"
  info "live: $tag (${new_td##*/}). Startup log should say: listening on :3000 (version $tag)"
}

# ---------- web ----------
deploy_web() {
  command -v npm >/dev/null || die "npm is required"
  [[ -z $(git status --porcelain -- frontend) ]] \
    || info "warning: frontend/ has uncommitted changes; they will be deployed"

  log "Building frontend"
  (cd frontend && npm ci && npm run build)
  [[ -f frontend/dist/index.html ]] || die "frontend/dist/index.html missing after build"
  aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null || die "bucket $BUCKET not found"

  log "Uploading to s3://$BUCKET"
  if [[ -d frontend/dist/assets ]]; then
    aws s3 sync frontend/dist/assets "s3://$BUCKET/assets" --only-show-errors \
      --cache-control "public,max-age=31536000,immutable"
    info "assets/ (cached 1 year; old files kept)"
  fi
  aws s3 sync frontend/dist "s3://$BUCKET" --only-show-errors \
    --exclude "assets/*" --exclude "index.html" --cache-control "no-cache"
  aws s3 cp frontend/dist/index.html "s3://$BUCKET/index.html" --only-show-errors --cache-control "no-cache"
  info "index.html and other top-level files (no-cache)"

  log "CloudFront invalidation"
  local dist inv
  dist=$(aws cloudfront list-distributions --output json | BUCKET=$BUCKET jq -r '
      [.DistributionList.Items[]? | select(any(.Origins.Items[]; .DomainName | startswith(env.BUCKET + ".s3."))) | .Id][0] // empty')
  [[ -n $dist ]] || die "no CloudFront distribution with origin $BUCKET found"
  inv=$(aws cloudfront create-invalidation --distribution-id "$dist" --paths "/index.html" "/" \
    --query Invalidation.Id --output text)
  info "invalidation $inv on $dist, waiting (usually under a minute)"
  aws cloudfront wait invalidation-completed --distribution-id "$dist" --id "$inv"
  info "live: https://$(aws cloudfront get-distribution --id "$dist" --query Distribution.DomainName --output text)"
}

case ${1:-} in
  api) deploy_api ;;
  web) deploy_web ;;
  all) deploy_api; deploy_web ;;
  *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
