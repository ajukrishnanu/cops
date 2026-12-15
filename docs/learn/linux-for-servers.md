# Linux for servers: study notes

> ✅ = used in COPS · 📘 = good to know

## SSH ✅
```bash
chmod 400 ~/.ssh/cops-key.pem                     # ssh refuses keys others can read
ssh -i ~/.ssh/cops-key.pem ec2-user@<IP>          # Amazon Linux user = ec2-user (Ubuntu = ubuntu)
scp -i key file ec2-user@<IP>:/opt/cops/          # copy files ✅ used by the archived deploy-ec2.sh
```
`~/.ssh/config` shortcut 📘:
```
Host cops
  HostName <ELASTIC_IP>
  User ec2-user
  IdentityFile ~/.ssh/cops-key.pem
```
→ `ssh cops`. Port forwarding 📘: `ssh -L 5433:<RDS_ENDPOINT>:5432 cops` lets you connect DBeaver on the laptop
to `localhost:5433`, tunnelled to the private RDS (a "bastion" pattern).
Session Manager 📘: `aws ssm start-session --target i-…` with no port 22 and no keys.

## Packages and services
- Amazon Linux 2023 / Fedora / RHEL: `dnf install` ✅. Ubuntu/Debian: `apt install`.
- **systemd**: `systemctl status|start|stop|restart|enable docker` ✅ (`enable` = start on boot).
  Logs: `journalctl -u docker -f`.
- **cloud-init** ✅ runs EC2 user data on first boot. Log: `/var/log/cloud-init-output.log`.

## Users and permissions
- `sudo` = run as root. `usermod -aG docker ec2-user` ✅ adds a user to a group (re-login to apply).
- `chmod 600 .env` ✅ (owner read/write only), `chmod +x script.sh` ✅, `chown user:group path` ✅.
- Permission digits: r=4 w=2 x=1 → `755` = rwxr-xr-x, `600` = rw-------, `400` = r--------.
- `umask 077` ✅ makes new files private by default.

## Memory, disk, CPU
```bash
free -h                 # RAM + swap ✅ (check the 1 GB swapfile)
df -h                   # disk usage, watch for Docker filling /
du -sh /var/lib/docker
top / htop              # processes
docker stats            # per-container usage ✅
```
**Swap** ✅: disk used as overflow RAM. Slow, but prevents the OOM killer from killing containers on a
1 GB box. `dmesg | grep -i oom` shows OOM kills.

## Files and logs
`tail -f file`, `less`, `grep -r "error" .`, `journalctl`, `/var/log/`. Docker logs: `docker logs -f`
(json-file under `/var/lib/docker/containers`, rotated ✅).

## Shell scripting basics ✅ (our scripts use these)
- `#!/usr/bin/env bash` + `set -euo pipefail`: exit on error, on unset variables, and on failures inside pipes.
- `${VAR:?message}` fails if unset; `${VAR:-default}` uses a default.
- `"$(command)"` substitution; always quote variables.
- Heredoc `<<'EOF'` (quoted = no variable expansion locally) used to send a script over ssh ✅.

## Security hygiene
Keep the OS patched (`dnf update`), SSH key-only login (default on EC2), restrict SSH by IP ✅, don't run apps
as root ✅, 📘 fail2ban, automatic security updates, CIS hardening.

## Interview-style questions
1. What does `set -euo pipefail` do? · 2. How do you find what's using disk or memory? · 3. What is swap?
4. How do you make a service start on boot? · 5. How would you reach a private DB from your laptop?
