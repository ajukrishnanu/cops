import type { Request } from 'express';
import type { Role } from '../enums/common.enums';

export type RequestUser = {
  userId: string;
  role: Role;
  email?: string;
};

export interface ExtendedRequest extends Request {
  requestId?: string;
  user?: RequestUser;
}

// What services return; SuccessResponseHandler turns it into the API envelope.
export interface ServiceResult<T> {
  data?: T;
  message?: string;
  count?: number;
}

export interface PaginationMeta {
  count: number;
  total_pages: number;
  current_page: number;
  per_page: number;
}

export interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data?: T;
  meta?: PaginationMeta;
}
