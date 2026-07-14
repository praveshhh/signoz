'use strict';
/**
 * agent.js — AI Agent Routes
 *
 * POST /api/agent/investigate
 *   Body: { task: string, customerId?: string }
 *   Runs the SRE Copilot LLM agent with tool-calling and returns
 *   a structured investigation result with full trace correlation.
 *
 * GET /api/agent/tools
 *   Returns the list of available tools (for documentation/UI).
 */

const express  = require('express');
const { v4: uuidv4 } = require('uuid');
const { trace, SpanStatusCode } = require('@opentelemetry/api');
const router   = express.Router();
const logger   = require('../logger');
const { runAgent } = require('../agent/orchestrator');
const { TOOL_DEFINITIONS } = require('../agent/tools');

const tracer = trace.getTracer('sre-copilot-routes', '1.0.0');

// ── POST /api/agent/investigate ───────────────────────────────────────────
router.post('/investigate', async (req, res, next) => {
  const { task, customerId } = req.body;

  if (!task || typeof task !== 'string') {
    return res.status(400).json({
      error: { message: '`task` field is required and must be a string', statusCode: 400 },
    });
  }

  const taskId    = uuidv4();
  const requestId = req.requestId;
  const startTime = Date.now();

  // ── Enrich the active HTTP span with agent context ────────────────────
  const activeSpan = trace.getActiveSpan();
  if (activeSpan) {
    activeSpan.setAttributes({
      'agent.task.id':      taskId,
      'agent.task.preview': task.slice(0, 100),
      'agent.customer.id':  customerId || 'none',
      'agent.task.length':  task.length,
    });
  }

  logger.info('Agent investigation started', { taskId, requestId, taskPreview: task.slice(0, 80) });

  try {
    const result = await runAgent({ taskId, task, requestId });

    const durationMs = Date.now() - startTime;

    if (activeSpan) {
      activeSpan.setAttributes({
        'agent.duration.ms':    durationMs,
        'agent.iterations':     result.iterations,
        'agent.total.tokens':   result.totalTokens,
        'agent.cost.usd':       result.estimatedCostUSD,
        'agent.steps':          result.steps.length,
      });
    }

    logger.info('Agent investigation completed', {
      taskId,
      requestId,
      durationMs,
      iterations:     result.iterations,
      totalTokens:    result.totalTokens,
      estimatedCostUSD: result.estimatedCostUSD,
    });

    return res.json({
      taskId,
      requestId,
      answer:         result.answer,
      steps:          result.steps,
      metadata: {
        iterations:       result.iterations,
        totalTokens:      result.totalTokens,
        estimatedCostUSD: result.estimatedCostUSD,
        durationMs,
      },
    });

  } catch (err) {
    const durationMs = Date.now() - startTime;

    if (activeSpan) {
      activeSpan.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      activeSpan.setAttribute('agent.duration.ms', durationMs);
    }

    logger.error('Agent investigation failed', {
      taskId,
      requestId,
      durationMs,
      error: err.message,
      stack: err.stack,
    });

    return next(err);
  }
});

// ── GET /api/agent/tools ──────────────────────────────────────────────────
router.get('/tools', (req, res) => {
  res.json({
    tools: TOOL_DEFINITIONS.map((t) => ({
      name:        t.function.name,
      description: t.function.description,
      parameters:  t.function.parameters,
    })),
  });
});

// ── POST /api/agent/demo ──────────────────────────────────────────────────
// Convenience endpoint for demos: pre-fills a realistic task
router.post('/demo', async (req, res, next) => {
  const scenarios = [
    {
      task:       'Customer CUS-1234 is complaining about a failed payment of $250. Please investigate and process a refund if appropriate.',
      customerId: 'CUS-1234',
    },
    {
      task:       'We have a complex refund situation for customer CUS-5678. The original transaction was $899 and they claim the product was never delivered. Process a complex refund investigation.',
      customerId: 'CUS-5678',
    },
    {
      task:       'Query the sre-copilot service traces and tell me which operations are failing most frequently.',
      customerId: null,
    },
  ];

  const scenario = scenarios[Math.floor(Math.random() * scenarios.length)];
  req.body = scenario;

  return router.handle(
    Object.assign(req, { url: '/investigate', path: '/investigate', route: null }),
    res,
    next
  );
});

module.exports = router;
