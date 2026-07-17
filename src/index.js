'use strict';
/**
 * index.js — Express Application Entry Point
 *
 * NOTE: This file must be started AFTER tracing.js is loaded:
 *   node --require ./src/tracing.js src/index.js
 */

require('dotenv').config();

const express = require('express');
const { requestId, spanEnrichment, errorHandler } = require('./middleware/telemetry');
const healthRouter = require('./routes/health');
const agentRouter  = require('./routes/agent');
const dashboardRouter = require('./routes/dashboard');
const logger       = require('./logger');

const app  = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// ── Body parsing ──────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// ── Telemetry middleware ───────────────────────────────────────────────────
app.use(requestId);
app.use(spanEnrichment);

// ── Routes ────────────────────────────────────────────────────────────────
app.use('/health',      healthRouter);
app.use('/api/agent',   agentRouter);
app.use('/api/dashboard', dashboardRouter);

const path = require('path');
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '../dashboards/brutalist-dashboard.html'));
});

// ── Root: API manifest ────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    name:        'SRE Copilot — Agents of SigNoz',
    version:     process.env.OTEL_SERVICE_VERSION || '1.0.0',
    description: 'AI-powered SRE assistant with full OpenTelemetry observability',
    endpoints: {
      health:      'GET  /health',
      investigate: 'POST /api/agent/investigate',
      demo:        'POST /api/agent/demo',
      tools:       'GET  /api/agent/tools',
      playbooks:   'GET  /api/agent/remediation/playbooks',
      awsStatus:   'GET  /api/agent/remediation/aws/status',
      autopilot:   'POST /api/agent/remediation/autopilot',
      alertWebhook: 'POST /api/agent/remediation/alert',
      dashboardImport: 'POST /api/dashboard/import',
      dashboardMetrics: 'GET  /api/dashboard/metrics',
      dashboardList: 'GET  /api/dashboard/list',
      dashboardSetup: 'POST /api/dashboard/auto-setup',
    },
    signoz: process.env.SIGNOZ_API_URL || 'http://localhost:3301',
  });
});

// ── 404 handler ───────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    error: { message: `Route ${req.method} ${req.path} not found`, statusCode: 404 },
  });
});

// ── Error handler (must be last) ──────────────────────────────────────────
app.use(errorHandler);

// ── Start server ──────────────────────────────────────────────────────────
const server = app.listen(PORT, '0.0.0.0', () => {
  logger.info('SRE Copilot server started', {
    port:        PORT,
    environment: process.env.NODE_ENV,
    service:     process.env.OTEL_SERVICE_NAME,
    signozUI:    'http://localhost:3301',
    apiBase:     `http://localhost:${PORT}`,
  });
});

// ── Graceful shutdown ─────────────────────────────────────────────────────
process.on('SIGTERM', () => {
  logger.info('SIGTERM received — shutting down gracefully');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
});

module.exports = app;
