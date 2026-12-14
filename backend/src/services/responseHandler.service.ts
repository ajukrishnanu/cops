import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { GLOBAL_CONSTANTS } from '../constants/global';
import type {
  ApiResponse,
  PaginationMeta,
  ServiceResult,
} from '../type/interfaces/common.interface';

export const RAW_RESPONSE_KEY = 'rawResponse';
// Skip the envelope, e.g. for health checks that load balancers and monitors read as-is.
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);

// Wraps what controllers return into { success: true, message?, data?, meta? }.
@Injectable()
export class SuccessResponseHandler<T> implements NestInterceptor<ServiceResult<T>, unknown> {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<ServiceResult<T>>): Observable<unknown> {
    const raw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (raw) return next.handle();

    const query = context.switchToHttp().getRequest<{ query: Record<string, string> }>().query;

    return next.handle().pipe(
      map((result): ApiResponse<T> => {
        const r = result ?? {};
        return {
          success: true,
          ...(r.message && { message: r.message }),
          ...(r.data !== undefined && { data: r.data }),
          ...(r.count !== undefined && { meta: paginationMeta(query, r.count) }),
        };
      }),
    );
  }
}

export function paginationMeta(
  query: { current_page?: string; per_page?: string },
  count: number,
): PaginationMeta {
  const page = Number.parseInt(query.current_page ?? '', 10);
  const size = Number.parseInt(query.per_page ?? '', 10);
  const current_page = page >= 1 ? page : GLOBAL_CONSTANTS.DEFAULT_PAGE_NUMBER;
  const per_page = size >= 1 ? size : GLOBAL_CONSTANTS.DEFAULT_PAGE_LIMIT;
  return { count, current_page, per_page, total_pages: Math.ceil(count / per_page) };
}
