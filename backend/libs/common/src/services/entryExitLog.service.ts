import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { SENSITIVE_FIELDS, UNLOGGED_PATH_PREFIXES } from '../constants/global';
import { WinstonLogger } from './winston.logger';

export function redact(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  return Object.fromEntries(
    Object.entries(body as Record<string, unknown>).map(([k, v]) =>
      SENSITIVE_FIELDS.includes(k) ? [k, '[redacted]'] : [k, v],
    ),
  );
}

// One "request" line on entry and one "response" line with status and duration on success.
// Failed requests are logged by ErrorHandler instead.
@Injectable()
export class EntryExitLogInterceptor implements NestInterceptor {
  constructor(private readonly logger: WinstonLogger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const url = req.originalUrl;
    if (UNLOGGED_PATH_PREFIXES.some((p) => url.startsWith(p))) return next.handle();

    const started = Date.now();
    this.logger.log('request', 'HTTP', {
      method: req.method,
      url,
      query: req.query,
      body: redact(req.body),
    });

    return next.handle().pipe(
      tap(() =>
        this.logger.log('response', 'HTTP', {
          method: req.method,
          url,
          statusCode: res.statusCode,
          durationMs: Date.now() - started,
        }),
      ),
    );
  }
}
