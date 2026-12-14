import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../../configs/env.config';
import { ServerConfigService } from '../../configs/server.config';
import { WinstonLogger } from '../../services/winston.logger';

// App-wide building blocks: validated config, the logger, the server setup.
@Global()
@Module({
  imports: [
    // Env vars come from Docker / ECS, never from a .env file inside the image.
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      cache: true,
      validate: validateEnv,
    }),
  ],
  providers: [WinstonLogger, ServerConfigService],
  exports: [WinstonLogger, ServerConfigService],
})
export class CoreModule {}
