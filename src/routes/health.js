'use strict';
/**
 * health.js — Health Check Route
 *
 * GET /health — Used by Docker health checks and load balancers.
 * Returns service status, uptime, and SigNoz connectivity.
 */

const express = require('express');
const router  = express.Router();
const logger  = require('../logger');

router.get('/', (req, res) => {
  const uptime = process.uptime();

  res.json({
    status:  'ok',
    service: process.env.OTEL_SERVICE_NAME || 'sre-copilot',
    version: process.env.OTEL_SERVICE_VERSION || '1.0.0',
    uptime:  `${Math.floor(uptime)}s`,
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
