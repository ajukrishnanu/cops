import type { ApiResponse, HealthDetails, HealthResult, Product } from './types';

// Relative URL: the browser calls the same origin that served the page.
// Locally nginx proxies /api to the api container; on AWS CloudFront routes /api/* to the ALB.
const API = '/api';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function getEnvelope<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { Accept: 'application/json' } });
  const body = (await res.json()) as ApiResponse<T>;
  if (!body.success) throw new ApiRequestError(body.message, res.status, body.requestId);
  return body.data;
}

// Health is not wrapped in the envelope. On 503 the error envelope carries the same details in errorDetail.
export async function getHealth(): Promise<HealthDetails> {
  const res = await fetch(`${API}/health`);
  const body = (await res.json()) as HealthResult | { errorDetail?: Partial<HealthResult> };
  if ('details' in body) return body.details;
  return body.errorDetail?.details ?? {};
}

export function getProducts(): Promise<Product[]> {
  return getEnvelope<Product[]>('/v1/products');
}
