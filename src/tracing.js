'use strict';
/**
 * tracing.js — OpenTelemetry SDK Bootstrap
 *
 * MUST be loaded before any application code via:
 *   node --require ./src/tracing.js src/index.js
 *
 * Configures:
 *  - Auto-instrumentation for HTTP, Express, fetch
 *  - OTLP HTTP exporter → SigNoz OTel Collector
 *  - Custom metrics SDK (PeriodicExportingMetricReader)
 *  - Resource attributes for rich dashboard filtering
 */

const { NodeSDK }                      = require('@opentelemetry/sdk-node');
const { getNodeAutoInstrumentations }  = require('@opentelemetry/auto-instrumentations-node');
const { OTLPTraceExporter }            = require('@opentelemetry/exporter-trace-otlp-http');
const { OTLPMetricExporter }           = require('@opentelemetry/exporter-metrics-otlp-http');
const { PeriodicExportingMetricReader } = require('@opentelemetry/sdk-metrics');
const { Resource }                     = require('@opentelemetry/resources');
const { SEMRESATTRS_SERVICE_NAME, SEMRESATTRS_SERVICE_VERSION, SEMRESATTRS_DEPLOYMENT_ENVIRONMENT } =
  require('@opentelemetry/semantic-conventions');

// ── Load env early (tracing.js runs before index.js) ─────────────────────
require('dotenv').config();

const SERVICE_NAME    = process.env.OTEL_SERVICE_NAME    || 'sre-copilot';
const SERVICE_VERSION = process.env.OTEL_SERVICE_VERSION || '1.0.0';
const OTLP_ENDPOINT   = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318';
const ENVIRONMENT     = process.env.NODE_ENV || 'development';

// ── Resource: labels that appear on every span & metric ───────────────────
const resource = new Resource({
  [SEMRESATTRS_SERVICE_NAME]:           SERVICE_NAME,
  [SEMRESATTRS_SERVICE_VERSION]:        SERVICE_VERSION,
  [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: ENVIRONMENT,
  'team.name':      'sre-copilot',
  'hackathon.name': 'agents-of-signoz',
});

// ── Trace Exporter → SigNoz OTel Collector ────────────────────────────────
const traceExporter = new OTLPTraceExporter({
  url: `${OTLP_ENDPOINT}/v1/traces`,
});

// ── Metrics Exporter → SigNoz OTel Collector ─────────────────────────────
const metricExporter = new OTLPMetricExporter({
  url: `${OTLP_ENDPOINT}/v1/metrics`,
});

const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 15_000, // flush every 15s
});

// ── SDK Bootstrap ─────────────────────────────────────────────────────────
const sdk = new NodeSDK({
  resource,
  traceExporter,
  metricReader,
  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-http': {
        // Skip /health so it doesn't pollute the trace view
        ignoreIncomingRequestHook: (req) => req.url === '/health',
      },
      '@opentelemetry/instrumentation-fs': { enabled: false },
    }),
  ],
});

// ── Start SDK ─────────────────────────────────────────────────────────────
sdk.start();
console.log(`[OTel] SDK started — exporting to ${OTLP_ENDPOINT}`);

// ── Graceful shutdown ─────────────────────────────────────────────────────
process.on('SIGTERM', () => {
  sdk.shutdown()
    .then(() => console.log('[OTel] SDK shut down cleanly'))
    .catch((err) => console.error('[OTel] Error during shutdown', err))
    .finally(() => process.exit(0));
});

module.exports = { sdk };
