import { ArgumentsHost, NotFoundException } from '@nestjs/common';
import { ErrorHandler } from './httpException.filter';
import type { WinstonLogger } from './winston.logger';

describe('ErrorHandler', () => {
  const logger = { error: jest.fn(), warn: jest.fn() } as unknown as WinstonLogger;
  const filter = new ErrorHandler(logger);
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', originalUrl: '/api/v1/x', body: { password: 'p' } }),
      getResponse: () => res,
    }),
  } as unknown as ArgumentsHost;

  beforeEach(() => jest.clearAllMocks());

  it('logs unexpected errors as 500 with redacted body and hides the details from the client', () => {
    const boom = new Error('db exploded');
    filter.catch(boom, host);

    expect(logger.error).toHaveBeenCalledWith(
      boom,
      'HTTP',
      expect.objectContaining({ statusCode: 500, body: { password: '[redacted]' } }),
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'Internal Server Error' }),
    );
  });

  it('logs client errors (4xx) as warnings and returns their message', () => {
    filter.catch(new NotFoundException('nope'), host);

    expect(logger.warn).toHaveBeenCalledWith(
      'nope',
      'HTTP',
      expect.objectContaining({ statusCode: 404 }),
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'nope' }));
  });
});
