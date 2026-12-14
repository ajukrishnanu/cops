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
| nginx container on EC2 (archived Part 1 version; still used locally) | one box, also proxies the API | no CDN, single point of failure |
| S3 + CloudFront ✅ | global CDN, ~free, scales infinitely, HTTPS via ACM | extra setup; API routing via CloudFront behaviours or CORS |
| Amplify Hosting / Vercel / Netlify 📘 | git-push deploys, previews | less control, another platform |

## TypeScript ✅
The frontend is TypeScript (`.tsx` for files with JSX, `.ts` for the rest), same as the backend.
```
frontend/
├─ src/
│  ├─ main.tsx          mounts <App /> inside <StrictMode>
│  ├─ App.tsx           page: health table + products table
│  ├─ api/types.ts      shapes the API returns (envelope, Product, health details)
│  ├─ api/client.ts     typed fetch helpers: getHealth(), getProducts()
│  └─ styles.css
├─ tsconfig.json        browser code (src/): DOM types, jsx: react-jsx, strict
├─ tsconfig.node.json   vite.config.ts, which runs in Node
└─ vite.config.ts
```
- **Vite does not type-check.** It strips types with esbuild (fast) and builds even if types are wrong. So
  `npm run build` = `npm run typecheck` (`tsc`, no output files: `noEmit`) **then** `vite build`. CI runs it.
- **Typing API responses:** `api/types.ts` mirrors the backend's `ApiResponse<T>`. The union
  `ApiSuccess<T> | ApiError` with `success: true | false` is a **discriminated union**: after
  `if (!body.success) throw …`, TypeScript knows `body.data` exists.
- `response.json()` returns `any`; the `as ApiResponse<T>` cast is a *promise*, not a check. 📘 For real
  runtime validation use `zod`, or generate the types from the backend's Swagger file
  (`openapi-typescript`), so frontend and backend can never drift apart.
- Useful strict options used here: `strict`, `noUncheckedIndexedAccess` (array access may be `undefined`),
  `noUnusedLocals`, `verbatimModuleSyntax` (forces `import type` for type-only imports).
- Component props are typed inline: `function StatusPill({ status }: { status?: HealthStatus })`.
- State is typed with generics: `useState<Product[]>([])`, `useState<string | null>(null)`.

## 📘 Later (Part 3)
State: React Query / TanStack Query for server data (caching, retries, refetch). Optimistic UI for "add to
cart". Show "reserved until 12:15" countdowns. Disable the Buy button while a request is in flight and send
an idempotency key.
