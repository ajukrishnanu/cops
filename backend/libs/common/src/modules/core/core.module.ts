import { DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../../configs/env.config';
import { ServerConfigService } from '../../configs/server.config';
import { APP_INFO, type AppInfo } from '../../constants/global';
import { WinstonLogger } from '../../services/winston.logger';

// App-wide building blocks: validated config, the logger, the server setup.
// Every service imports CoreModule.forRoot({ serviceName, title }) once in its AppModule.
@Global()
@Module({})
export class CoreModule {
  static forRoot(app: AppInfo): DynamicModule {
    return {
      module: CoreModule,
      imports: [
        // Env vars come from Docker / ECS, never from a .env file inside the image.
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          cache: true,
          validate: validateEnv,
        }),
      ],
      providers: [{ provide: APP_INFO, useValue: app }, WinstonLogger, ServerConfigService],
      exports: [APP_INFO, WinstonLogger, ServerConfigService],
    };
  }
}
