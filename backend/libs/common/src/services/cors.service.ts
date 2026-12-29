import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

// The browser normally reaches the API on the same origin as the page (nginx locally, CloudFront on AWS),
// so CORS is off unless CORS_ORIGINS lists other origins, e.g. "http://localhost:5173" for the Vite dev server.
export function corsOptions(origins: string | undefined): CorsOptions {
  const allowed = (origins ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return {
    origin: allowed.length ? allowed : false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  };
}
