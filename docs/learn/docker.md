# Docker: study notes

> ✅ = used in COPS · 📘 = good to know, not used here

## 1. Mental model
- **Image**: a read-only template (filesystem layers + metadata such as CMD, ENV, EXPOSE). It's built once and
  runs anywhere. Think of it as a "class".
- **Container**: a running (or stopped) instance of an image, with a thin writable layer on top. The "object".
  Deleting a container deletes that writable layer, so persistent data belongs in **volumes**.
- **Registry**: stores images (Docker Hub, ✅ Amazon ECR, GHCR). Image name format: `registry/repo:tag`,
  e.g. `123.dkr.ecr.ap-south-1.amazonaws.com/cops-api:3f2a1b`.
- **Engine / daemon (`dockerd`)**: does the work. The `docker` CLI talks to it over a socket.
- **Not a VM**: containers share the host kernel. Isolation comes from Linux **namespaces** (pid, net, mnt, uts,
  ipc, user: what a process can *see*) and **cgroups** (CPU and memory: what it can *use*). So containers start
  in milliseconds and use little RAM, but a Linux container needs a Linux kernel (Docker Desktop runs a small VM
  on Mac/Windows).

## 2. Layers and build cache ✅
Each Dockerfile instruction that changes files (`RUN`, `COPY`, `ADD`) creates a layer. Layers are cached and
shared between images. A cache **miss** on one layer rebuilds every layer after it.

**Rule:** put what changes rarely first. That's why COPS does:
```dockerfile
COPY package.json package-lock.json ./   # changes rarely
RUN npm ci --omit=dev                    # cached unless deps change
COPY src ./src                           # changes often → only this layer rebuilds
```
If you `COPY . .` first, every code edit reinstalls all dependencies.

## 3. Dockerfile instructions
| Instruction | Meaning | Notes |
|---|---|---|
| `FROM image AS name` ✅ | base image; `AS` names a stage | prefer pinned, small tags: `node:20-alpine`, not `node:latest` |
| `WORKDIR /app` ✅ | cd (creates dir) | avoid `RUN cd …` |
| `COPY src dst` ✅ | copy from build context | `--from=stage` copies from another stage; `--chown=user` |
| `ADD` ✅ | like COPY, plus URLs and auto-extracts tar | prefer COPY unless you need those features (we used it to fetch the RDS CA) |
| `RUN cmd` ✅ | run at **build** time, makes a layer | chain with `&&` and clean caches in the same RUN |
| `ENV K=V` ✅ | env var at build **and** run time | not for secrets (visible in `docker inspect`/history) |
| `ARG K=V` 📘 | build-time-only variable | `docker build --build-arg K=V`; still not for secrets |
| `EXPOSE 3000` ✅ | documentation only | does **not** publish a port; `-p` does |
| `USER node` ✅ | run as non-root from here on | |
| `HEALTHCHECK` ✅ | command Docker runs periodically | status → `healthy` / `unhealthy` |
| `CMD [...]` ✅ | default command (overridable) | use the **exec form** (JSON array) so the process gets signals |
| `ENTRYPOINT [...]` 📘 | fixed executable; CMD becomes its args | e.g. `ENTRYPOINT ["node"]`, `CMD ["src/index.js"]` |
| `VOLUME`, `LABEL`, `SHELL`, `STOPSIGNAL`, `ONBUILD` 📘 | rarely needed | |

**Exec form vs shell form:** `CMD ["node","src/index.js"]` makes node PID 1 and it receives SIGTERM from
`docker stop`. `CMD node src/index.js` runs under `/bin/sh -c`, the shell may not forward the signal, and
Docker kills it after 10 s. COPS also handles SIGTERM in `src/index.js` for graceful shutdown.
📘 `docker run --init` or `tini` adds a tiny init process that reaps zombie processes.

## 4. Multi-stage builds ✅
Build tools stay in early stages; the final stage copies only the output.
- `cops-web`: stage 1 `node` runs `vite build`; stage 2 `nginx` gets only `/dist`. Result: ~75 MB, no Node.
- `cops-api`: stage 1 installs prod deps; stage 2 copies `node_modules` + source.
Benefits: smaller images, faster pulls, fewer CVEs, no compilers or source maps in production.
Build one stage only: `docker build --target build .`

## 5. `.dockerignore` ✅
Everything in the build directory (the *context*) is sent to the daemon. Ignore `node_modules`, `dist`, `.git`
and `.env`: it speeds up builds, avoids overwriting the image's `node_modules` with the host's, and keeps
secrets out of images.

## 6. Networking ✅
| Driver | What | When |
|---|---|---|
| **bridge** (default) | private virtual network on the host; NAT to the outside | single host ✅ |
| **user-defined bridge** ✅ | like bridge, plus **DNS by container/service name** and isolation | always prefer this over the default bridge |
| host 📘 | container uses the host's network stack directly, no isolation and no port mapping | max performance, Linux only |
| none 📘 | no network | batch jobs, security |
| overlay 📘 | spans multiple hosts | Swarm |
| macvlan/ipvlan 📘 | container gets its own LAN IP | legacy apps |

- **Publishing:** `-p 8080:80` = host 8080 → container 80. `-p 127.0.0.1:5433:5432` binds on localhost only ✅.
  ⚠️ Published ports bypass `ufw`, because Docker writes its own iptables rules.
- Containers on the same user-defined network reach each other on **container ports** (`api:3000`); publishing
  is only for traffic coming from outside Docker.
- `localhost` inside a container means **that container**, not the host. On Docker Desktop, reach the host via
  `host.docker.internal`; on Linux add `--add-host=host.docker.internal:host-gateway`.
- Embedded DNS server at `127.0.0.11` inside containers.
- `internal: true` network ✅ = no outbound internet.

## 7. Storage ✅
| Type | Syntax | Managed by | Use for |
|---|---|---|---|
| **Named volume** ✅ | `-v pgdata:/var/lib/postgresql/data` | Docker (`/var/lib/docker/volumes`) | DB data, anything persistent |
| **Bind mount** ✅ | `-v ./init.sql:/docker-entrypoint-initdb.d/x.sql:ro` | you (host path) | config files, source code for live reload in dev |
| tmpfs 📘 | `--tmpfs /tmp` | RAM | scratch data, secrets in memory |
| Anonymous volume 📘 | `-v /data` | Docker, random name | avoid; hard to track |

- Data in a volume survives `docker rm` and `docker compose down`, but **not** `down -v` or `docker volume rm`.
- Backup a volume: `docker run --rm -v pgdata:/d -v $PWD:/b alpine tar czf /b/pg.tgz -C /d .`
- For databases, use `pg_dump` instead of copying files from a running DB.
- `:ro` = read-only mount ✅.

## 8. Environment variables and secrets ✅
- Sources: `ENV` in the Dockerfile → `-e K=V` / `--env-file` / compose `environment:` → the app reads `process.env`.
- 12-factor: **same image for every environment; config through env**. COPS uses one image locally and on AWS.
- Secrets: never put them in `ENV`/`ARG` or `COPY` them in (they're visible in `docker history` and in layers).
  Better options, in order: orchestrator secrets (ECS/K8s secrets ← AWS Secrets Manager/SSM), 📘 Docker/compose
  `secrets:` (files under `/run/secrets`), 📘 BuildKit `RUN --mount=type=secret` for build-time tokens, then
  env vars from a protected `.env` (✅ COPS: `.env` mode 600, written from SSM).

## 9. Health, restarts, resources ✅
- `HEALTHCHECK` / compose `healthcheck:` → `docker ps` shows `(healthy)`; compose `depends_on: condition:
  service_healthy` waits for it.
- Restart policies: `no` · `on-failure[:N]` · `always` · `unless-stopped` ✅ (survives reboots, but not a manual stop).
- Limits: `--memory 256m --cpus 0.5`; compose `deploy.resources.limits` ✅. Hitting the memory limit gets the
  container OOM-killed (exit code 137).
- Exit codes: 0 ok · 1 app error · 137 SIGKILL/OOM · 143 SIGTERM.

## 10. Security checklist
- ✅ Non-root `USER`; ✅ small base (alpine/distroless); ✅ pin versions; ✅ no secrets in image;
  ✅ registry scanning (ECR scan on push); ✅ hide server banners.
- 📘 `docker scout cves`, `trivy image cops-api` for local scanning.
- 📘 `--read-only` root filesystem + tmpfs; `--cap-drop ALL`; `--security-opt no-new-privileges`.
- 📘 Pin by digest (`node:20-alpine@sha256:…`) for reproducible builds; sign images (cosign).
- ⚠️ Being in the `docker` group is effectively root on the host. Protect who can SSH in.
- 📘 Rootless Docker / Podman.

## 11. Registries ✅
```bash
aws ecr get-login-password --region R | docker login -u AWS --password-stdin ACCT.dkr.ecr.R.amazonaws.com
docker tag cops-api:latest ACCT.dkr.ecr.R.amazonaws.com/cops-api:3f2a1b
docker push ACCT.dkr.ecr.R.amazonaws.com/cops-api:3f2a1b
```
Tag with something immutable (git SHA ✅) as well as `latest`, so rollbacks are possible.
ECR lifecycle policies delete old images ✅.

## 12. Multi-architecture 📘
Apple Silicon and AWS Graviton (`t4g`) are **arm64**; t3 is **amd64**. An image built on an M1 Mac won't run on
t3 ("exec format error"). Fix: `docker build --platform linux/amd64` ✅ (in `push-images.sh`), or
`docker buildx build --platform linux/amd64,linux/arm64 --push` for a multi-arch manifest.

## 13. BuildKit 📘
Default builder now. Extras: `RUN --mount=type=cache,target=/root/.npm npm ci` (persistent npm cache),
`--mount=type=secret`, parallel stages, `# syntax=docker/dockerfile:1` header ✅ (enables `ADD --chmod`).

## 14. Cheat sheet
```bash
# images
docker build -t name:tag .            docker images            docker rmi IMG
docker history IMG                    docker image inspect IMG docker pull / push
# containers
docker run -d --name x -p 8080:80 -e K=V -v vol:/path IMG
docker ps [-a]                        docker logs -f --tail 100 x
docker exec -it x sh                  docker stop / start / restart / rm x
docker inspect x                      docker stats                docker top x
docker cp x:/path ./local
# networks & volumes
docker network ls / inspect / create  docker volume ls / inspect / rm
# cleanup
docker system df                      docker system prune [-a] [--volumes]   # ⚠️ -a and --volumes delete a lot
docker image prune -f                 docker builder prune
```

## 15. Orchestration landscape 📘
- **Docker Compose** ✅: one host, dev/small prod.
- **Docker Swarm**: multi-host, built into Docker, simple; little used today.
- **Kubernetes** (EKS/GKE/AKS): industry standard. Pods, Deployments, Services, Ingress, ConfigMaps/Secrets,
  HPA autoscaling. Powerful but complex.
- **ECS** (AWS): AWS-native. Task definition ≈ compose service, Service = keeps N tasks running behind an ALB.
  **Fargate** = serverless capacity (no EC2 to manage). The natural next step for COPS.

## 16. Common mistakes
- Using `latest` tags in production → you don't know what's running.
- `COPY . .` before installing dependencies → slow builds.
- Running DB data in the container layer (no volume) → data lost on recreate.
- `localhost` in a container's config to reach another container → use the service name.
- Forgetting `.dockerignore` → huge context, host `node_modules` overriding the image's.
- Shell-form CMD → slow and unclean shutdowns.

## 17. Interview-style questions
1. Image vs container? · 2. How does layer caching work and how do you optimise it? · 3. Why multi-stage?
4. CMD vs ENTRYPOINT? · 5. Volume vs bind mount? · 6. How do two containers talk? Why not localhost?
7. `EXPOSE` vs `-p`? · 8. How do you handle secrets? · 9. What does exit code 137 mean?
10. Container vs VM? · 11. How would you make an image smaller and more secure?
