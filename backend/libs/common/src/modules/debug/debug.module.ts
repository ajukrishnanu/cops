import { Module } from '@nestjs/common';
import { ConditionalModule } from '@nestjs/config';
import { DebugController } from './debug.controller';

@Module({ controllers: [DebugController] })
class DebugRoutesModule {}

// Import DebugModule in an app's AppModule: the routes exist only when DEBUG_ROUTES_ENABLED=true.
export const DebugModule = ConditionalModule.registerWhen(
  DebugRoutesModule,
  (env: NodeJS.ProcessEnv) => env.DEBUG_ROUTES_ENABLED === 'true',
);
