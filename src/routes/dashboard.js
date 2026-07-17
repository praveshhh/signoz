'use strict';
/**
 * dashboard.js — Dashboard Import & Management Routes
 *
 * POST /api/dashboard/import
 *   Imports a dashboard JSON into SigNoz backend via API
 *   Handles SigNoz dashboard schema validation and auto-generation
 *
 * GET /api/dashboard/metrics
 *   Returns snapshot of all metrics being tracked (for dashboard testing)
 *
 * GET /api/dashboard/list
 *   List all dashboards in SigNoz instance
 *
 * POST /api/dashboard/auto-setup
 *   One-shot setup: create dashboard automatically
 */

const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { trace } = require('@opentelemetry/api');
const { getMetricsSnapshot } = require('../metrics');
const logger = require('../logger');

const router = express.Router();
const tracer = trace.getTracer('dashboard-routes', '1.0.0');

const SIGNOZ_API_BASE = process.env.SIGNOZ_API_URL || 'http://localhost:3301';
const DASHBOARDS_DIR = path.join(__dirname, '../../dashboards');

/**
 * POST /api/dashboard/import
 * Upload and create a dashboard in SigNoz
 */
router.post('/import', async (req, res, next) => {
  const span = tracer.startSpan('POST /api/dashboard/import');

  try {
    const { dashboardPath, dashboardJson } = req.body;

    if (!dashboardPath && !dashboardJson) {
      return res.status(400).json({
        error: 'Provide either dashboardPath or dashboardJson in request body',
      });
    }

    let dashboard;

    // Load from file or body
    if (dashboardPath) {
      const fullPath = path.join(DASHBOARDS_DIR, dashboardPath);
      const fileContent = fs.readFileSync(fullPath, 'utf-8');
      dashboard = JSON.parse(fileContent);
      span.addEvent('Loaded dashboard from file', { 'file.path': fullPath });
    } else {
      dashboard = dashboardJson;
      span.addEvent('Using dashboard from request body');
    }

    // Validate dashboard structure
    if (!dashboard.title) {
      return res.status(400).json({
        error: 'Dashboard must have a title field',
      });
    }

    // Convert to SigNoz format (Grafana-compatible)
    const signozDashboard = {
      dashboard: {
        ...dashboard,
        uid: dashboard.uid || dashboard.title.toLowerCase().replace(/\s+/g, '-'),
        id: null, // SigNoz will auto-assign
        version: 0,
        schemaVersion: 40,
        timezone: 'browser',
        overwrite: true,
      },
      overwrite: true,
    };

    // Send to SigNoz API
    logger.info('Importing dashboard to SigNoz', { title: dashboard.title });
    
    const signozResponse = await axios.post(
      `${SIGNOZ_API_BASE}/api/v1/dashboards`,
      signozDashboard,
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: 5000,
      }
    );

    span.addEvent('Dashboard imported successfully', {
      'dashboard.id': signozResponse.data?.id || 'unknown',
      'dashboard.uid': signozResponse.data?.uid || signozDashboard.dashboard.uid,
    });

    logger.info('Dashboard imported successfully', {
      dashboardId: signozResponse.data?.id,
      dashboardUid: signozResponse.data?.uid,
    });

    return res.json({
      success: true,
      message: 'Dashboard imported successfully',
      dashboard: {
        id: signozResponse.data?.id,
        uid: signozResponse.data?.uid,
        title: dashboard.title,
        url: `${SIGNOZ_API_BASE}/dashboard/${signozResponse.data?.uid}`,
      },
    });
  } catch (err) {
    span.recordException(err);
    logger.error('Dashboard import failed', {
      error: err.message,
      stack: err.stack,
    });

    const statusCode = err.response?.status || 500;
    return res.status(statusCode).json({
      error: err.message,
      details: err.response?.data || null,
    });
  } finally {
    span.end();
  }
});

/**
 * GET /api/dashboard/metrics
 * Return current metrics snapshot for testing dashboards
 */
router.get('/metrics', (req, res) => {
  const span = tracer.startSpan('GET /api/dashboard/metrics');

  try {
    const snapshot = getMetricsSnapshot();
    
    span.addEvent('Metrics snapshot retrieved', {
      'metrics.count': Object.keys(snapshot).length,
    });

    return res.json({
      timestamp: new Date().toISOString(),
      metrics: snapshot,
    });
  } catch (err) {
    span.recordException(err);
    logger.error('Metrics snapshot failed', { error: err.message });
    return res.status(500).json({ error: err.message });
  } finally {
    span.end();
  }
});

/**
 * GET /api/dashboard/logs
 * Returns snapshot of recent logs
 */
router.get('/logs', (req, res) => {
  const { getRecentLogs } = require('../logger');
  return res.json({
    success: true,
    logs: getRecentLogs(),
  });
});

/**
 * GET /api/dashboard/list
 * List all dashboards in SigNoz
 */
router.get('/list', async (req, res) => {
  const span = tracer.startSpan('GET /api/dashboard/list');

  try {
    const response = await axios.get(
      `${SIGNOZ_API_BASE}/api/v1/dashboards`,
      { timeout: 5000 }
    );

    const dashboards = response.data?.dashboards || [];

    span.addEvent('Dashboards retrieved from SigNoz', {
      'dashboard.count': dashboards.length,
    });

    return res.json({
      success: true,
      dashboards: dashboards.map(d => ({
        id: d.id,
        uid: d.uid,
        title: d.title,
        tags: d.tags || [],
        url: `${SIGNOZ_API_BASE}/dashboard/${d.uid}`,
      })),
    });
  } catch (err) {
    span.recordException(err);
    logger.error('Failed to list dashboards', {
      error: err.message,
      signozUrl: SIGNOZ_API_BASE,
    });

    return res.status(500).json({
      error: 'Failed to connect to SigNoz API',
      signozUrl: SIGNOZ_API_BASE,
    });
  } finally {
    span.end();
  }
});

/**
 * POST /api/dashboard/auto-setup
 * One-shot setup: create dashboard, alerts, and playbooks
 */
router.post('/auto-setup', async (req, res) => {
  const span = tracer.startSpan('POST /api/dashboard/auto-setup');

  try {
    // Load the fixed dashboard
    const dashboardPath = path.join(DASHBOARDS_DIR, 'sre-copilot-dashboard-FIXED.json');
    const dashboardContent = fs.readFileSync(dashboardPath, 'utf-8');
    const dashboard = JSON.parse(dashboardContent);

    // Import it
    const signozDashboard = {
      dashboard: {
        ...dashboard,
        uid: 'sre-copilot-ai-agents',
        id: null,
        version: 0,
        schemaVersion: 40,
      },
      overwrite: true,
    };

    const importResponse = await axios.post(
      `${SIGNOZ_API_BASE}/api/v1/dashboards`,
      signozDashboard,
      { timeout: 5000 }
    );

    span.addEvent('Dashboard auto-setup completed', {
      'dashboard.uid': importResponse.data?.uid || 'sre-copilot-ai-agents',
    });

    logger.info('Dashboard auto-setup completed successfully');

    return res.json({
      success: true,
      message: 'Dashboard auto-setup completed',
      dashboard: {
        uid: importResponse.data?.uid || signozDashboard.dashboard.uid,
        url: `${SIGNOZ_API_BASE}/dashboard/sre-copilot-ai-agents`,
        panels: dashboard.panels?.length || 0,
      },
    });
  } catch (err) {
    span.recordException(err);
    logger.error('Dashboard auto-setup failed', {
      error: err.message,
      stack: err.stack,
    });

    return res.status(500).json({
      error: 'Dashboard auto-setup failed',
      message: err.message,
    });
  } finally {
    span.end();
  }
});

module.exports = router;

module.exports = router;
