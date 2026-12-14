// Shapes returned by the NestJS API (backend/src/type/interfaces/common.interface.ts and the products DTO).

export interface PaginationMeta {
  count: number;
  current_page: number;
  per_page: number;
  total_pages: number;
}

export interface ApiSuccess<T> {
  success: true;
  message?: string;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiError {
  success: false;
  message: string;
  errorDetail?: unknown;
  requestId?: string;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export interface Product {
  id: string;
  sku: string;
  name: string;
  priceCents: number;
  stock: number;
}

// Terminus health check (/api/health). Each dependency reports "up" or "down" plus extra fields.
export type HealthStatus = 'up' | 'down';

export interface HealthDetails {
  api?: { status: HealthStatus; version?: string };
  database?: { status: HealthStatus; version?: string; ssl?: boolean; message?: string };
  redis?: { status: HealthStatus; message?: string };
}

export interface HealthResult {
  status: 'ok' | 'error' | 'shutting_down';
  details: HealthDetails;
}
