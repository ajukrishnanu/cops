import { Inject, Injectable, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import { APP_INFO, type AppInfo, GLOBAL_CONSTANTS } from '../constants/global';
import { corsOptions } from '../services/cors.service';
import { EntryExitLogInterceptor } from '../services/entryExitLog.service';
import { ErrorHandler } from '../services/httpException.filter';
import { SuccessResponseHandler } from '../services/responseHandler.service';
import { setHeaders } from '../services/setHeaders.service';
import { CustomValidationPipe } from '../services/validation.service';
import { WinstonLogger } from '../services/winston.logger';
import type { EnvironmentVariables } from './env.config';

// Everything that wires the HTTP server lives here, so main.ts stays two lines.
@Injectable()
export class ServerConfigService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly logger: WinstonLogger,
    @Inject(APP_INFO) private readonly app: AppInfo,
  ) {}

  async configure(app: NestExpressApplication): Promise<void> {
    this.applyHttpPipeline(app);
    if (this.config.get('SWAGGER_ENABLED', { infer: true })) this.setupSwagger(app);

    const port = this.config.get('PORT', { infer: true });
    await app.listen(port, '0.0.0.0');
    this.logger.log(
      `listening on :${port} (version ${this.config.get('APP_VERSION', { infer: true })})`,
      'Bootstrap',
    );
  }

  // Headers, CORS, prefix/versioning, validation, error format, logging, response envelope.
  // Public so e2e tests run requests through exactly the same pipeline.
  applyHttpPipeline(app: NestExpressApplication): void {
    app.useLogger(this.logger);
    // Proxies in front of the API (TRUST_PROXY_HOPS): 1 = nginx locally, 2 = CloudFront + ALB on AWS.
    app.set('trust proxy', this.config.get('TRUST_PROXY_HOPS', { infer: true }));
    app.disable('x-powered-by');

    setHeaders(app);
    app.enableCors(corsOptions(this.config.get('CORS_ORIGINS', { infer: true })));
    app.use(compression());

    app.setGlobalPrefix(GLOBAL_CONSTANTS.globalPrefix);
    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: GLOBAL_CONSTANTS.defaultVersion,
    });

    app.useGlobalPipes(new CustomValidationPipe());
    app.useGlobalFilters(new ErrorHandler(this.logger));
    app.useGlobalInterceptors(
      new EntryExitLogInterceptor(this.logger),
      new SuccessResponseHandler(app.get(Reflector)),
    );
    app.enableShutdownHooks();
  }

  private setupSwagger(app: NestExpressApplication): void {
    const doc = new DocumentBuilder()
      .setTitle(this.app.title)
      .setDescription('Concurrent Order Processing System')
      .setVersion(this.config.get('APP_VERSION', { infer: true }))
      .build();
    SwaggerModule.setup(GLOBAL_CONSTANTS.swaggerPath, app, () =>
      SwaggerModule.createDocument(app, doc),
    );
  }
}
