# syntax=docker/dockerfile:1.7
# Used for LOCAL development only. On AWS the built files are uploaded to S3 and served by CloudFront.

# ---- build: compile React with Vite ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
# Build-time settings baked into the JS bundle (see src/sentry.ts). Empty DSN = Sentry off.
ARG VITE_SENTRY_DSN=""
ARG VITE_SENTRY_ENVIRONMENT=local
ARG VITE_SENTRY_TRACES_SAMPLE_RATE=1
ARG VITE_APP_VERSION=local
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN \
    VITE_SENTRY_ENVIRONMENT=$VITE_SENTRY_ENVIRONMENT \
    VITE_SENTRY_TRACES_SAMPLE_RATE=$VITE_SENTRY_TRACES_SAMPLE_RATE \
    VITE_APP_VERSION=$VITE_APP_VERSION
COPY . .
RUN npm run build

# ---- runtime: nginx that runs as a non-root user (listens on 8080, not 80) ----
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
