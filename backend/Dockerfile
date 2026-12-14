# syntax=docker/dockerfile:1.7
# NestJS API image. Same image runs locally (compose) and on AWS (ECS Fargate).

ARG NODE_VERSION=22

# ---- base: shared starting point ----
FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app

# ---- deps: all dependencies (incl. dev, needed to compile TypeScript) ----
FROM base AS deps
COPY package.json package-lock.json ./
# BuildKit cache mount: the npm download cache survives between builds, so rebuilds are fast.
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- build: compile TS -> JS ----
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ---- prod-deps: a clean install of production dependencies only ----
# --omit=optional: TypeORM lists ts-node/typescript as optional peers (for its CLI); npm marks them
# "devOptional" and would otherwise ship ~25 MB of compiler we never use at runtime.
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --omit=optional

# ---- runtime: only what is needed to run ----
FROM base AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    PORT=3000
LABEL org.opencontainers.image.title="cops-api" \
      org.opencontainers.image.revision="${APP_VERSION}"

# The app is started with plain `node`; package managers are not needed at runtime (less to attack).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# Amazon RDS root CA bundle, used to verify the database's TLS certificate.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem

# Files stay owned by root and are only readable by the app user: the app cannot modify its own code.
COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]

# Exec form: node is PID 1 and receives SIGTERM directly (graceful shutdown).
CMD ["node", "dist/main.js"]
