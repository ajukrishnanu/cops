import { Global, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { shutdownTelemetry } from './sdk';

@Injectable()
class TelemetryLifecycle implements OnApplicationShutdown {
  // Runs on SIGTERM (app.enableShutdownHooks): push what is still buffered before the process exits.
  async onApplicationShutdown(): Promise<void> {
    await shutdownTelemetry();
  }
}

@Global()
@Module({ providers: [TelemetryLifecycle] })
export class TelemetryModule {}
