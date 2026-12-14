# React frontend: study notes (infrastructure angle)

> ✅ = used in COPS · 📘 = good to know

## Build vs run ✅
A React app is **compiled to static files** (`vite build` → `dist/index.html` + hashed `assets/*.js|css`).
In production nothing "runs" React on the server: any static file server works (nginx ✅, S3 + CloudFront 📘).
That's why the final `cops-web` image is just nginx plus files.

## Environment variables: the big gotcha
- Vite inlines `import.meta.env.VITE_*` **at build time**. Changing an env var on the server later does nothing.
  The value is baked into the JS, and **anything in it is public** (never put secrets there).
- To use one image in many environments: ✅ call relative URLs (`/api/...`) and let the proxy route them, or
  📘 load a runtime `config.json` / `window.__CONFIG__` that nginx serves per environment.

## Routing ✅
Client-side routers (React Router) handle `/orders/42` in the browser. On refresh the server gets
`/orders/42` and must return `index.html`; that's the nginx `try_files … /index.html` fallback.

## Caching ✅
- Hashed assets (`index-CUxsJJFy.js`) never change → `Cache-Control: public, max-age=31536000, immutable` ✅.
- `index.html` must not be cached for long, or users won't get new deployments.

## Dev setup ✅
`npm run dev` (Vite, port 5173) with `server.proxy` forwarding `/api` to `localhost:3000`: same origin, no CORS.

## Hosting options compared
| Option | Pros | Cons |
|---|---|---|
| nginx container on EC2 ✅ | one box, also proxies the API | no CDN, single point of failure |
| S3 + CloudFront 📘 | global CDN, ~free, scales infinitely, HTTPS via ACM | extra setup; API routing via CloudFront behaviours or CORS |
| Amplify Hosting / Vercel / Netlify 📘 | git-push deploys, previews | less control, another platform |

## 📘 Later (Part 3)
State: React Query / TanStack Query for server data (caching, retries, refetch). Optimistic UI for "add to
cart". Show "reserved until 12:15" countdowns. Disable the Buy button while a request is in flight and send
an idempotency key.
