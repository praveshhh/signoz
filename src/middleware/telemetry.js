'use strict';
/**
 * telemetry.js — Express Middleware for Request-Level Span Enrichment
 *
 * Augments the auto-instrumented HTTP span (from OTel Express instrumentation)
 * with application-level attributes and injects request IDs.
 */

const { trace, context } = require('@opentelemetry/api');
const { v4: uuidv4 }    = require('uuid');
const logger            = require('../logger');
const { activeRequests } = require('../metrics');

/**
 * requestId middleware — generate/propagate a unique request ID
 * injected into spans, logs, and response headers.
 */
function requestId(req, res, next) {
  const id = req.headers['x-request-id'] || uuidv4();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

/**
 * spanEnrichment — adds business-level attributes to the active HTTP span.
 */
function spanEnrichment(req, res, next) {
  activeRequests.add(1);

  const span = trace.getActiveSpan();
  if (span) {
    span.setAttributes({
      'http.request.id':   req.requestId,
      'http.user.agent':   req.headers['user-agent'] || 'unknown',
      'app.route':         req.route?.path || req.path,
    });
  }

  // Decrement active requests when response finishes
  res.on('finish', () => {
    activeRequests.add(-1);

    const span = trace.getActiveSpan();
    if (span) {
      span.setAttribute('http.response.status_code', res.statusCode);
    }

    logger.info('HTTP request completed', {
      method:     req.method,
      path:       req.path,
      statusCode: res.statusCode,
      requestId:  req.requestId,
      userAgent:  req.headers['user-agent'],
    });
  });

  next();
}

/**
 * errorHandler — catch-all Express error handler.
 * Records exceptions on the active span and returns structured error JSON.
 */
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  const span = trace.getActiveSpan();
  if (span) {
    span.recordException(err);
  }

  logger.error('Unhandled request error', {
    requestId: req.requestId,
    method:    req.method,
    path:      req.path,
    error:     err.message,
    stack:     err.stack,
  });

  const statusCode = err.statusCode || err.status || 500;

  res.status(statusCode).json({
    error: {
      message:   err.message || 'Internal Server Error',
      requestId: req.requestId,
      statusCode,
    },
  });
}

module.exports = { requestId, spanEnrichment, errorHandler };
