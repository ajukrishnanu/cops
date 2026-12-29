// Loaded first by main.ts (before Nest, Express, pg, winston...): installs OpenTelemetry instrumentation.
import { startTelemetry } from '@cops/telemetry/sdk';

startTelemetry({ serviceName: 'cops-products' });
