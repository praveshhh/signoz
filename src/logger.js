'use strict';
/**
 * logger.js — Winston Logger with OpenTelemetry Trace Correlation
 *
 * Every log line automatically includes the active traceId and spanId,
 * enabling direct click-through from a SigNoz log entry → trace view.
 */

const { createLogger, format, transports } = require('winston');
const { trace, context } = require('@opentelemetry/api');

// ── Custom format: inject active traceId + spanId ─────────────────────────
const traceContextFormat = format((info) => {
  const activeSpan = trace.getActiveSpan();

  if (activeSpan) {
    const spanContext = activeSpan.spanContext();
    info.traceId = spanContext.traceId;
    info.spanId  = spanContext.spanId;
    info.traceFlags = spanContext.traceFlags;
  }

  return info;
});

// ── Rolling in-memory buffer for dashboard ───────────────────────────────
const recentLogs = [];
const MAX_LOGS = 50;

const dashboardBufferFormat = format((info) => {
  // Store a clone of the log info
  recentLogs.unshift({ ...info });
  if (recentLogs.length > MAX_LOGS) {
    recentLogs.pop();
  }
  return info;
});

// ── Logger instance ───────────────────────────────────────────────────────
const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(
    traceContextFormat(),
    dashboardBufferFormat(),
    format.timestamp({ format: 'ISO' }),
    format.errors({ stack: true }),
    format.json(),           // Structured JSON — ClickHouse loves this
  ),
  defaultMeta: {
    service:     process.env.OTEL_SERVICE_NAME    || 'sre-copilot',
    version:     process.env.OTEL_SERVICE_VERSION || '1.0.0',
    environment: process.env.NODE_ENV             || 'development',
  },
  transports: [
    new transports.Console({
      // Pretty-print in dev, compact in prod
      format: process.env.NODE_ENV === 'development'
        ? format.combine(format.colorize(), format.simple())
        : format.json(),
    }),
  ],
});

module.exports = logger;
module.exports.getRecentLogs = () => recentLogs;
