#!/usr/bin/env bash
# Run on your LAPTOP after push-images.sh. Copies the compose file + scripts to EC2 and (re)starts the stack.
#   IMAGE_TAG=abc1234 ./scripts/deploy.sh <ec2-public-ip> [path/to/key.pem]
set -euo pipefail

HOST="${1:?usage: deploy.sh <ec2-public-ip> [key.pem]}"
KEY="${2:-$HOME/.ssh/cops-key.pem}"
TAG="${IMAGE_TAG:-latest}"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "ec2-user@${HOST}")

cd "$(dirname "$0")/.."

echo ">> copying files to ${HOST}:/opt/cops"
"${SSH[@]}" 'mkdir -p /opt/cops/scripts'
scp -i "$KEY" docker-compose.prod.yml "ec2-user@${HOST}:/opt/cops/"
scp -i "$KEY" scripts/load-env-from-ssm.sh "ec2-user@${HOST}:/opt/cops/scripts/"

echo ">> deploying tag ${TAG}"
"${SSH[@]}" "IMAGE_TAG=${TAG} bash -s" <<'REMOTE'
set -euo pipefail
cd /opt/cops
bash scripts/load-env-from-ssm.sh
set -a; . ./.env; set +a
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY"
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d --remove-orphans
docker image prune -f
sleep 5
docker compose -f docker-compose.prod.yml ps
curl -s localhost/api/health; echo
REMOTE

echo ">> open http://${HOST}/"
