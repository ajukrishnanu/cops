import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';

// Source maps let Sentry show your original TypeScript instead of minified JS in stack traces.
// They are uploaded to Sentry at build time and then deleted, so they are never served to browsers.
// Only active when all three are set (a Sentry auth token is a secret: pass it from your shell, never commit it).
const uploadSourceMaps = Boolean(
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT,
);

// In `npm run dev`, forward /api to the local backend so the browser sees one origin (no CORS needed).
// In Docker, nginx does the same job (see nginx.conf).
export default defineConfig({
  plugins: [
    react(),
    ...(uploadSourceMaps
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            release: { name: `cops-web@${process.env.VITE_APP_VERSION ?? 'dev'}` },
            sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
          }),
        ]
      : []),
  ],
  build: { sourcemap: uploadSourceMaps ? 'hidden' : false },
  server: {
    port: 5173,
    proxy: { '/api': process.env.VITE_API_PROXY || 'http://localhost:3000' },
  },
});
