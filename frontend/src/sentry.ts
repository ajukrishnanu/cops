import * as Sentry from '@sentry/react';

// Browser error + performance monitoring. Imported first by main.tsx.
// Values are baked in at build time by Vite (only VITE_* variables reach browser code):
//   VITE_SENTRY_DSN                  Sentry project key; empty = Sentry off
//   VITE_SENTRY_ENVIRONMENT          e.g. local, staging, production
//   VITE_SENTRY_TRACES_SAMPLE_RATE   0..1 share of page loads / navigations traced
//   VITE_APP_VERSION                 release name, matches the uploaded source maps
const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (dsn) {
  Sentry.init({
    dsn,
    environment: (import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined) ?? import.meta.env.MODE,
    release: `cops-web@${(import.meta.env.VITE_APP_VERSION as string | undefined) ?? 'dev'}`,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 1),
    // Add sentry-trace / baggage / traceparent headers to our own API calls only (never third parties),
    // so a page load in the browser and the backend spans it caused form ONE trace in Sentry.
    tracePropagationTargets: [/^\/api\//],
    propagateTraceparent: true,
    sendDefaultPii: false,
  });
}

export { Sentry };
