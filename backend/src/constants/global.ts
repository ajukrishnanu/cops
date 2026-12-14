export const GLOBAL_CONSTANTS = {
  serviceName: 'cops-api',
  globalPrefix: 'api',
  defaultVersion: '1',
  swaggerPath: 'api/docs',
  DEFAULT_PAGE_LIMIT: 10,
  DEFAULT_PAGE_NUMBER: 1,
  MAX_PAGE_LIMIT: 100,
};

// Never written to logs.
export const SENSITIVE_FIELDS = [
  'password',
  'confirmPassword',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
];

// Requests to these paths are not logged (load-balancer health checks every few seconds).
export const UNLOGGED_PATH_PREFIXES = ['/api/health'];

export const REQUEST_ID_HEADER = 'x-request-id';
