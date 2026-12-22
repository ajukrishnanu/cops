# Study notes

Personal reference for the COPS upskilling project. Each note starts with what **this project uses** (✅),
then what's **good to know but not used here** (📘), plus cheat sheets and interview-style questions.
🔜 marks topics needed in Parts 2–3.

## Suggested reading order
| # | Note | Why |
|---|---|---|
| 1 | [docker.md](docker.md) | images, layers, multi-stage, networking, volumes, security |
| 2 | [docker-compose.md](docker-compose.md) | how the local stack is wired |
| 3 | [networking-basics.md](networking-basics.md) | IPs, ports, DNS, HTTP, TLS, reverse proxy, CORS |
| 4 | [aws.md](aws.md) | IAM, VPC, ECS, ALB, CloudFront, RDS, ElastiCache, Secrets Manager, costs |
| 4b | [aws-setup-explained.md](aws-setup-explained.md) | every Console setup step: what it builds, why each value, what breaks if wrong |
| 5 | [ci-cd.md](ci-cd.md) | GitHub Actions, OIDC, rolling deploys, rollbacks, DB migrations in CD |
| 6 | [production-vs-study.md](production-vs-study.md) | study vs production-shaped vs full production |
| 7 | [nestjs.md](nestjs.md) | modules, DI, pipes, TypeORM, Terminus, testing |
| 8 | [nodejs-backend.md](nodejs-backend.md) | event loop, config, liveness vs readiness, graceful shutdown |
| 9 | [react-frontend.md](react-frontend.md) | build-time env, SPA routing, caching, hosting options |
| 10 | [linux-for-servers.md](linux-for-servers.md) | SSH, systemd, permissions (mostly the archived EC2 version) |
| 11 | [postgresql.md](postgresql.md) | SQL → indexes → transactions, isolation, locks (**read before Part 2**) |
| 12 | [concurrency-patterns.md](concurrency-patterns.md) | overselling, reservations, idempotency, queues (**Parts 2–3**) |
| — | [archive-ec2-single-server/](archive-ec2-single-server/README.md) | the first, ~free single-EC2 version, kept for comparison |

## Hands-on exercises
1. Locally: stop Valkey (`docker compose stop redis`). Watch `/api/health` turn 503 and the card go red.
2. `docker compose down` then `up`: products still there? Now `down -v`: gone? Explain why.
3. Connect as `cops_app` and try `DROP TABLE products`. Why does it fail? Where is that role created?
4. Change the service's auto scaling max from 3 to 2 in the Console. What else changes, and why nothing else?
5. On AWS: `aws ecs stop-task` the running task and watch ECS replace it while the site stays up.
6. Deploy a commit whose `/api/health/live` returns 500. Watch the circuit breaker roll back.
7. Query JSON logs in CloudWatch Logs Insights: `fields @timestamp, level, message | sort @timestamp desc`.
8. Run the `postgresql.md §15` exercises in two terminals.
