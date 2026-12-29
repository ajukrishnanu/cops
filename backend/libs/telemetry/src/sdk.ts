import { metrics } from '@opentelemetry/api';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { ExpressLayerType } from '@opentelemetry/instrumentation-express';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import type { IncomingMessage } from 'node:http';

// OpenTelemetry setup shared by every service. It must run BEFORE express, pg, ioredis, winston... are
// required, because instrumentations work by patching those modules when they load. That's why each app
// calls it from its own src/instrument.ts, imported as the very first line of main.ts.
//
// Where the data goes is configured with standard OTel env vars (no code change per environment):
//   OTEL_EXPORTER_OTLP_ENDPOINT   e.g. http://lgtm:4318 (OTLP over HTTP/protobuf)
//   OTEL_SDK_DISABLED=true        turn everything off (unit tests, or no collector around)
//   OTEL_METRIC_EXPORT_INTERVAL   ms between metric pushes (default here: 15000)

export interface TelemetryOptions {
  serviceName: string;
}

let sdk: NodeSDK | undefined;

// Load-balancer / Docker health probes every few seconds would drown the real traces.
const IGNORED_PATHS = ['/api/health'];
const ignoreIncoming = (req: IncomingMessage) =>
  IGNORED_PATHS.some((p) => req.url?.startsWith(p) ?? false);

export function startTelemetry(options: TelemetryOptions): void {
  if (sdk || process.env.OTEL_SDK_DISABLED === 'true') return;

  sdk = new NodeSDK({
    // Attributes attached to every span, metric and log: they say WHO produced the data.
    resource: defaultResource().merge(
      resourceFromAttributes({
        [ATTR_SERVICE_NAME]: options.serviceName,
        [ATTR_SERVICE_VERSION]: process.env.APP_VERSION ?? 'dev',
        'service.namespace': 'cops',
        'deployment.environment.name': process.env.NODE_ENV ?? 'development',
      }),
    ),
    // Exporters read OTEL_EXPORTER_OTLP_ENDPOINT and append /v1/traces, /v1/metrics, /v1/logs.
    traceExporter: new OTLPTraceExporter(),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 15_000),
      }),
    ],
    logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-http': { ignoreIncomingRequestHook: ignoreIncoming },
        // Keep route handler / controller / DB spans; skip one span per Express middleware (helmet, cors...).
        '@opentelemetry/instrumentation-express': {
          ignoreLayersType: [ExpressLayerType.MIDDLEWARE],
        },
        // Adds trace_id / span_id to every Winston log line AND forwards the lines to the OTel logs
        // pipeline (through @opentelemetry/winston-transport), so Grafana can jump log <-> trace.
        '@opentelemetry/instrumentation-winston': { disableLogSending: false },
        // Very chatty, little value for an API: every file read / DNS lookup / socket as a span.
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
        // Express 5 routes through the 'router' package: one span per middleware again. Express + Nest
        // instrumentations already name the route and controller, so this adds only noise.
        '@opentelemetry/instrumentation-router': { enabled: false },
      }),
    ],
  });
  sdk.start();
}

// Flushes buffered spans/metrics/logs. Called on graceful shutdown (TelemetryModule).
export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) return;
  const current = sdk;
  sdk = undefined;
  await current.shutdown();
}

// Meter for custom business metrics, e.g. meter('cops-products').createCounter('products.listed').
// Safe to call even when telemetry is disabled: it then returns a no-op meter.
export const meter = (name: string) => metrics.getMeter(name);
