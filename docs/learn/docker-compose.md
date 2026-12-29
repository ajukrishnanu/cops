# Docker Compose: study notes

> ✅ = used in COPS · 📘 = good to know

Compose describes a multi-container app in YAML. `docker compose up` creates networks, volumes and
containers in dependency order. Compose v2 is a Docker CLI plugin (`docker compose`, with a space). The old
Python `docker-compose` (hyphen) is retired.

## File anatomy ✅
```yaml
name: cops                     # project name → prefixes resources: cops-api-1, cops_pgdata
services:
  api:
    build: ./backend           # or: build: { context: ./backend, dockerfile: Dockerfile, target: runtime, args: {...} }
    image: repo/cops-api:tag   # with build: = the tag to give the result; without build: = image to pull
    environment: { K: V }      # or a list "K=V"
    env_file: [.env]           # 📘 loads vars into the container
    ports: ["8080:80"]
    expose: ["3000"]           # 📘 doc only, like EXPOSE
    volumes: ["pgdata:/var/lib/postgresql/data", "./x:/y:ro"]
    networks: [frontend, backend]
    depends_on:
      postgres: { condition: service_healthy }   # service_started | service_healthy | service_completed_successfully
    healthcheck: { test: [...], interval: 5s, timeout: 3s, retries: 10, start_period: 10s }
    restart: unless-stopped
    command: [...]             # override CMD
    entrypoint: [...]          # 📘 override ENTRYPOINT
    deploy: { resources: { limits: { memory: 256m, cpus: "0.5" } }, replicas: 1 }
    logging: { driver: json-file, options: { max-size: 10m, max-file: "3" } }
    profiles: [debug]          # 📘 only started with --profile debug
networks: { frontend: {}, backend: { internal: true } }
volumes: { pgdata: {} }
secrets: { db_pw: { file: ./db_pw.txt } }     # 📘 mounted at /run/secrets/db_pw
```

## Variables: two different things ⚠️
1. **Interpolation**: `${VAR}` *in the YAML* is filled when compose reads the file, from your shell env and
   from the `.env` file next to the compose file ✅.
   - `${VAR:-default}` ✅ default if unset/empty · `${VAR:?error}` ✅ fail if missing · `$$` ✅ literal `$`
2. **Container env**: `environment:` / `env_file:` is what the *process* sees.
The `.env` file feeds #1 automatically; it only feeds #2 if you list it in `env_file:` or reference the
variables in `environment:`. Check the final result with `docker compose config` ✅.

## Networks ✅
Without `networks:` every service joins `<project>_default` and can reach every other. COPS splits
`frontend` / `backend` so `web` can't touch the database. A service's name is its hostname; 📘 `aliases:` add more.

## depends_on ✅
The plain list form only orders *start*; it does **not** wait for readiness. Use `condition: service_healthy`
with a `healthcheck`. Apps should still retry connections (the DB can restart later).

## Multiple files and environments
- ✅ COPS uses two separate files: `docker-compose.yml` (local) and `docker-compose.prod.yml` (EC2), with `-f`.
- 📘 Override pattern: `compose.yml` (base) + `compose.override.yml` (auto-loaded in dev) +
  `-f compose.yml -f compose.prod.yml` (merged). Less duplication, more indirection.
- 📘 `include:` other compose files; `extends:` a service.
- 📘 `profiles:` for optional tools (pgAdmin, mailhog): `docker compose --profile tools up`.

## Development tricks 📘
- Bind-mount source + `node --watch` for hot reload:
  `volumes: ["./backend/src:/app/src"]`, `command: npm run dev`.
- `docker compose watch` with a `develop.watch` section: sync or rebuild on file change.
- `docker compose run --rm api node script.js` ✅ one-off task (we use it for `init-db.js`).

## Scaling 📘
`docker compose up -d --scale api=3`: needs no fixed `container_name` and no host port on that service; nginx
then load-balances via Docker DNS round-robin (resolved at startup unless you use a `resolver`).
Compose is still one host: no self-healing across machines. That's what ECS/K8s are for.

## Command cheat sheet
```bash
docker compose up -d --build          # build if needed, start detached
docker compose ps                     # status + health
docker compose logs -f api            # follow logs of one service
docker compose exec products sh          # shell into running container
docker compose run --rm api <cmd>     # one-off container
docker compose restart products
docker compose pull                   # pull newer images (prod)
docker compose config                 # show final merged YAML with variables filled in
docker compose down                   # stop + remove containers & networks (volumes kept)
docker compose down -v                # ...and volumes ⚠️ data loss
docker compose -f docker-compose.prod.yml <cmd>
```

## Interview-style questions
1. Does `depends_on` wait for the DB to be ready? · 2. Difference between `.env` and `env_file`?
3. How do services find each other? · 4. How would you run different config for dev and prod?
5. What survives `docker compose down`? · 6. When would you move from Compose to ECS/Kubernetes?
