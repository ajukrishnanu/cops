import { Inject, Injectable, LoggerService } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { inspect } from 'node:util';
import * as winston from 'winston';
import type { EnvironmentVariables } from '../configs/env.config';
import { buildWinstonOptions } from '../configs/winston.config';
import { APP_INFO, type AppInfo } from '../constants/global';
import { requestContext } from './requestContext.service';

type Meta = Record<string, unknown>;

// Nest calls log(message, context), error(message, stack, context), so the last string argument is the context.
@Injectable()
export class WinstonLogger implements LoggerService {
  private readonly logger: winston.Logger;

  constructor(config: ConfigService<EnvironmentVariables, true>, @Inject(APP_INFO) app: AppInfo) {
    this.logger = winston.createLogger(
      buildWinstonOptions({
        level: config.get('LOG_LEVEL', { infer: true }),
        json: config.get('LOG_FORMAT', { infer: true }) === 'json',
        toFile: config.get('LOG_TO_FILE', { infer: true }),
        service: app.serviceName,
      }),
    );
  }

  log(message: unknown, ...params: unknown[]) {
    this.write('info', message, params);
  }

  warn(message: unknown, ...params: unknown[]) {
    this.write('warn', message, params);
  }

  debug(message: unknown, ...params: unknown[]) {
    this.write('debug', message, params);
  }

  verbose(message: unknown, ...params: unknown[]) {
    this.write('verbose', message, params);
  }

  fatal(message: unknown, ...params: unknown[]) {
    this.write('error', message, params, { fatal: true });
  }

  error(message: unknown, ...params: unknown[]) {
    const meta: Meta = {};
    const rest = [...params];
    if (message instanceof Error) {
      meta.stack = message.stack;
    } else if (typeof rest[0] === 'string' && rest.length > 1) {
      meta.stack = rest.shift();
    } else if (typeof rest[0] === 'string' && rest[0].includes('\n    at ')) {
      meta.stack = rest.shift();
    }
    this.write('error', message, rest, meta);
  }

  private write(level: string, message: unknown, params: unknown[], meta: Meta = {}) {
    // Nest passes the context last (log(msg, ctx)); our own calls pass it before a fields object.
    const context = params.find((p): p is string => typeof p === 'string');
    const requestId = requestContext.get()?.requestId;
    const fields: Meta = { ...meta };
    if (context) fields.context = context;
    if (requestId) fields.requestId = requestId;
    for (const p of params) {
      if (p && typeof p === 'object' && !Array.isArray(p)) Object.assign(fields, p);
    }
    this.logger.log(level, this.toText(message), fields);
  }

  private toText(data: unknown): string {
    if (data instanceof Error) return data.message;
    if (typeof data === 'string') return data;
    return inspect(data, { depth: 5, breakLength: Infinity });
  }
}
