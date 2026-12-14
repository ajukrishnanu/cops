import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { REQUEST_ID_HEADER } from '../constants/global';
import { requestContext } from '../services/requestContext.service';
import type { ExtendedRequest } from '../type/interfaces/common.interface';

const VALID_ID = /^[\w-]{8,64}$/;

// Gives every request an id (reuses a well-formed incoming X-Request-Id), returns it in the response header,
// and makes it available to the logger for everything that runs during the request.
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: ExtendedRequest, res: Response, next: NextFunction) {
    const incoming = req.header(REQUEST_ID_HEADER);
    const requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    req.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);
    requestContext.run({ requestId }, next);
  }
}
