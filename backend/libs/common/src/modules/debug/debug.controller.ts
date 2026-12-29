import { Controller, Get, InternalServerErrorException, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { setTimeout as sleep } from 'node:timers/promises';

// Only registered when DEBUG_ROUTES_ENABLED=true (see DebugModule). Handy to see what an error or a slow
// request looks like in Tempo, Loki and Grafana without breaking real code.
@ApiTags('debug')
@Controller('debug')
export class DebugController {
  // Unexpected bug -> 500, an error log line with stack trace + trace_id, an error span in Tempo.
  @Get('error')
  error(): never {
    throw new Error('Debug: unexpected error');
  }

  // Handled 5xx (an HttpException) -> logged as an error too, details hidden from the client.
  @Get('http-500')
  http500(): never {
    throw new InternalServerErrorException('Debug: explicit 500');
  }

  // Slow request -> shows up in the latency graphs and as a long span in Tempo.
  @Get('slow')
  async slow(@Query('ms') ms = '1500') {
    const wait = Math.min(Number(ms) || 0, 10_000);
    await sleep(wait);
    return { data: { waitedMs: wait } };
  }
}
