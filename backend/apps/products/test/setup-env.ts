// Runs before test files are imported: CoreModule validates the environment at import time.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_HOST: 'unused',
  DB_NAME: 'unused',
  DB_USER: 'unused',
  DB_PASSWORD: 'unused',
  LOG_LEVEL: 'error',
  SWAGGER_ENABLED: 'false',
});
