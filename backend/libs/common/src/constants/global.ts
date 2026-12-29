export const GLOBAL_CONSTANTS = {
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

// Injection token for the running service's identity (set by CoreModule.forRoot in each app).
export const APP_INFO = Symbol('APP_INFO');

export interface AppInfo {
  // Machine name used in logs, traces and metrics, e.g. "cops-products".
  serviceName: string;
  // Human title for Swagger, e.g. "COPS Products API".
  title: string;
}
