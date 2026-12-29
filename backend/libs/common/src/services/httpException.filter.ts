import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { requestContext } from './requestContext.service';
import { redact } from './entryExitLog.service';
import { WinstonLogger } from './winston.logger';

const DEFAULT_KEYS = new Set(['statusCode', 'message', 'error']);

// Every error leaves the API in the same shape:
// { success: false, message, errorDetail?, requestId }
// 5xx details are logged but never sent to the client.
@Injectable()
@Catch()
export class ErrorHandler implements ExceptionFilter {
  constructor(private readonly logger: WinstonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();

    const isHttp = exception instanceof HttpException;
    const statusCode = isHttp ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const message =
      isHttp && statusCode < 500
        ? exception.message
        : (STATUS_CODES[statusCode] ?? 'Internal Server Error');
    const errorDetail = isHttp ? this.detail(exception) : undefined;

    const logFields = {
      method: req.method,
      url: req.originalUrl,
      statusCode,
      body: redact(req.body),
    };
    if (statusCode >= 500) {
      this.logger.error(
        exception instanceof Error ? exception : String(exception),
        'HTTP',
        logFields,
      );
    } else {
      this.logger.warn(message, 'HTTP', logFields);
    }

    res.status(statusCode).json({
      success: false,
      message,
      ...(errorDetail !== undefined && { errorDetail }),
      requestId: requestContext.get()?.requestId,
    });
  }

  // Extra information the exception carries, e.g. validation errors or health-check details.
  private detail(exception: HttpException): unknown {
    const body = exception.getResponse();
    if (typeof body !== 'object' || body === null) return undefined;
    const extra = Object.fromEntries(Object.entries(body).filter(([k]) => !DEFAULT_KEYS.has(k)));
    return Object.keys(extra).length ? extra : undefined;
  }
}
