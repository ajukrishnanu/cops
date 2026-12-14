#!/usr/bin/env bash
# Run on your LAPTOP. Builds both images and pushes them to Amazon ECR.
#   AWS_REGION=ap-south-1 ./scripts/push-images.sh [tag]
# Needs: docker, aws cli configured (aws configure) with ECR push rights, repos cops-web and cops-api created.
set -euo pipefail

TAG="${1:-$(git rev-parse --short HEAD 2>/dev/null || echo latest)}"
REGION="${AWS_REGION:?set AWS_REGION, e.g. ap-south-1}"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"
# t3.micro is x86_64 -> linux/amd64. Use linux/arm64 if you chose a t4g (Graviton) instance.
PLATFORM="${PLATFORM:-linux/amd64}"

cd "$(dirname "$0")/.."

echo ">> logging in to ${REGISTRY}"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"

for svc in web:frontend api:backend; do
  name="${svc%%:*}"; dir="${svc##*:}"
  image="${REGISTRY}/cops-${name}"
  echo ">> building ${image}:${TAG} from ./${dir}"
  docker build --platform "$PLATFORM" -t "${image}:${TAG}" -t "${image}:latest" "./${dir}"
  docker push "${image}:${TAG}"
  docker push "${image}:latest"
done

echo ">> done. Deploy with: IMAGE_TAG=${TAG} ./scripts/deploy.sh <ec2-public-ip>"
