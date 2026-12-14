#!/bin/bash
# EC2 "User data" script for Amazon Linux 2023. Paste into: Launch instance > Advanced details > User data.
# Runs once, as root, on first boot. Log: /var/log/cloud-init-output.log
set -euxo pipefail

# 1. Docker engine (from the Amazon Linux repo) and start it on every boot
dnf update -y
dnf install -y docker git
systemctl enable --now docker
usermod -aG docker ec2-user          # lets ec2-user run docker without sudo (after re-login)

# 2. Docker Compose v2 plugin (not packaged in AL2023, so install the release binary)
COMPOSE_VERSION=v2.32.4
ARCH=$(uname -m)                     # x86_64 or aarch64
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-${ARCH}" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# 3. 1 GB swap file: t3.micro only has 1 GB RAM, swap prevents out-of-memory kills
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=1024
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile swap swap defaults 0 0' >> /etc/fstab
fi

# 4. App folder
mkdir -p /opt/cops
chown ec2-user:ec2-user /opt/cops
