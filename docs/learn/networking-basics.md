# Networking basics: study notes

> ✅ = used in COPS · 📘 = good to know

## IP addresses and ports
- **IPv4** `13.234.10.5`. Private ranges (not routable on the internet): `10.0.0.0/8`, `172.16.0.0/12` ✅
  (Docker uses `172.x`), `192.168.0.0/16`. `127.0.0.1` = this machine. `0.0.0.0` in a *listen* address means
  "all interfaces"; in a firewall rule `0.0.0.0/0` means "anyone".
- **CIDR** `/16` = first 16 bits fixed → 65,536 addresses; `/24` → 256; `/32` = exactly one IP ✅ (SSH "My IP").
- **Port** identifies the program: 22 SSH ✅, 80 HTTP ✅, 443 HTTPS, 3000 our API ✅, 5432 Postgres ✅, 6379 Redis ✅.
- A server that listens on `127.0.0.1` is reachable only locally; on `0.0.0.0`, from outside too (if the
  firewall allows). Inside a container, apps must listen on `0.0.0.0` to be reachable from other containers.
- **NAT**: many private IPs share one public IP (home router, Docker bridge, AWS NAT gateway).

## TCP/IP layers (simplified)
Application (HTTP, DNS, SSH, Postgres protocol) → Transport (**TCP**: reliable, ordered; **UDP**: fast,
no guarantees) → Network (IP, routing) → Link (Ethernet/Wi-Fi). "Layer 4 vs layer 7 load balancer" refers to
transport vs application.

## DNS ✅
Name → IP. Record types: `A` (IPv4), `AAAA` (IPv6), `CNAME` (alias to another name, e.g. RDS endpoints),
`MX`, `TXT`, `NS`. TTL = cache time. Tools: `dig api.example.com`, `nslookup`.
Docker has its own DNS ✅ (service name → container IP). AWS VPC has one at `.2` of the VPC CIDR.

## HTTP ✅
- Request: method (`GET` read, `POST` create, `PUT`/`PATCH` update, `DELETE`), path, headers, body.
- Response: status + headers + body. Status codes: `200 OK`, `201 Created`, `204 No Content`, `301/302`
  redirect, `304 Not Modified`, `400` bad input, `401` not logged in, `403` forbidden, `404`, `409 Conflict`
  (🔜 out of stock / version clash), `422`, `429 Too Many Requests`, `500`, `502 Bad Gateway` (proxy couldn't
  reach upstream: e.g. nginx can't reach api), `503` ✅ (our health endpoint when a dependency is down), `504`
  upstream timeout.
- **Idempotent** methods: GET, PUT, DELETE (repeat = same result). POST is not, hence idempotency keys.
- Headers to know: `Content-Type`, `Authorization`, `Cache-Control` ✅, `Host` ✅, `X-Forwarded-For` ✅,
  `Set-Cookie`, `ETag`.
- `curl -v http://host/api/health` shows the whole exchange.

## HTTPS / TLS
TLS encrypts the connection and proves the server's identity with a **certificate** signed by a trusted **CA**.
- COPS: browser → EC2 is HTTP (study shortcut); API → RDS is TLS ✅ with the RDS CA bundle ✅.
- Production: free certificates from **ACM** (on ALB/CloudFront) or **Let's Encrypt** (certbot/Caddy on a
  single box) 📘. Redirect 80 → 443, add HSTS.
- `sslmode` in Postgres: `disable` < `require` (encrypt, no identity check) < `verify-ca` < `verify-full` (also
  checks the hostname).

## Reverse proxy ✅ (nginx in COPS)
Clients talk to the proxy and the proxy forwards to backends. Benefits: one public port and origin, serving
static files, TLS termination, load balancing, caching, compression, rate limits, hiding internal services.
Our `nginx.conf`:
- `location /api/ { proxy_pass http://api:3000; }`: no trailing slash on `proxy_pass` keeps the `/api` prefix
  (with a trailing slash nginx would replace the matched part).
- `X-Forwarded-For`/`X-Real-IP`: the backend sees the real client IP (set `app.set('trust proxy', 1)` in Express).
- `try_files $uri $uri/ /index.html`: SPA fallback so `/orders/42` loads React instead of a 404.
- 📘 `upstream` block with several servers for load balancing; `gzip on`; `limit_req` for rate limits.

## CORS
Browsers block JS from calling a *different origin* (scheme + host + port) unless the server sends
`Access-Control-Allow-Origin`. COPS avoids it entirely ✅: the page and the API share an origin through nginx
(and through the Vite dev proxy locally). If the frontend moves to CloudFront with an API on another domain,
either route `/api/*` through CloudFront to the ALB (same origin again) or enable CORS in Express (`cors` package)
for that exact origin.

## Firewalls
- AWS Security Groups ✅ (stateful), NACLs (stateless).
- Linux: `iptables`/`nftables`, `ufw`, `firewalld`. ⚠️ Docker-published ports bypass ufw.

## Debugging toolbox
```bash
curl -v URL            # HTTP request details
nc -vz host 5432       # is a TCP port reachable? ✅ used in verification
ss -ltnp               # what is listening locally, and which process
dig name / nslookup    # DNS
traceroute host        # path
ping host              # ICMP (often blocked on AWS by SG; not a reliable test)
docker compose exec products wget -qO- http://redis:6379   # test from inside the container network
```
Troubleshooting order: DNS resolves? → port reachable (SG/firewall)? → service listening on the right
interface? → app-level error (logs)?

## Interview-style questions
1. What happens when you type a URL in the browser? · 2. TCP vs UDP? · 3. What is a reverse proxy?
4. 502 vs 504? · 5. What is CORS and how do you avoid or configure it? · 6. What does `/24` mean?
7. Why does an app in Docker need to listen on 0.0.0.0?
