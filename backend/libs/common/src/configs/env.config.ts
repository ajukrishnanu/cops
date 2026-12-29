import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator';

const toBool = ({ obj, key }: { obj: Record<string, unknown>; key: string }) =>
  obj[key] === true || obj[key] === 'true';

export class EnvironmentVariables {
  @IsIn(['development', 'production', 'test'])
  NODE_ENV: string = 'development';

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  APP_VERSION: string = 'dev';

  @IsIn(['error', 'warn', 'info', 'debug', 'verbose'])
  LOG_LEVEL: string = 'info';

  @IsIn(['json', 'text'])
  LOG_FORMAT: string = 'text';

  @Transform(toBool)
  @IsBoolean()
  LOG_TO_FILE: boolean = false;

  @Transform(toBool)
  @IsBoolean()
  SWAGGER_ENABLED: boolean = true;

  // Adds /api/v1/debug/* routes that throw or respond slowly, to see errors and slow requests in Grafana/Tempo/Loki.
  // Never enable in production.
  @Transform(toBool)
  @IsBoolean()
  DEBUG_ROUTES_ENABLED: boolean = false;

  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  // How many proxies in front of the API append to X-Forwarded-For: 1 locally (nginx),
  // 2 on AWS (CloudFront, then the ALB). Express uses it to find the real client IP for req.ip.
  @IsInt()
  @Min(0)
  @Max(5)
  TRUST_PROXY_HOPS: number = 1;

  @IsString()
  DB_HOST: string;

  @IsInt()
  DB_PORT: number = 5432;

  @IsString()
  DB_NAME: string;

  @IsString()
  DB_USER: string;

  @IsString()
  DB_PASSWORD: string;

  @Transform(toBool)
  @IsBoolean()
  DB_SSL: boolean = false;

  @IsInt()
  @Min(1)
  DB_POOL_MAX: number = 10;

  @IsString()
  REDIS_HOST: string = 'localhost';

  @IsInt()
  REDIS_PORT: number = 6379;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @Transform(toBool)
  @IsBoolean()
  REDIS_TLS: boolean = false;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const details = errors.map(
      (e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
    );
    throw new Error(`Invalid environment configuration:\n  ${details.join('\n  ')}`);
  }
  return validated;
}
