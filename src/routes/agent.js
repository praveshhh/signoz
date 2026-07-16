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
const { runRemediationAutopilot, listRemediationPlaybooks, getAwsIntegrationStatus } = require('../agent/remediation');

const tracer = trace.getTracer('sre-copilot-routes', '1.0.0');

// ── Shared investigation logic ─────────────────────────────────────────────
async function runInvestigation(req, res, next) {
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
}

// ── POST /api/agent/investigate ───────────────────────────────────────────
router.post('/investigate', runInvestigation);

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

// GET /api/agent/remediation/playbooks
router.get('/remediation/playbooks', (req, res) => {
  res.json({
    playbooks: listRemediationPlaybooks(),
  });
});

// GET /api/agent/remediation/aws/status
router.get('/remediation/aws/status', (req, res) => {
  res.json(getAwsIntegrationStatus());
});

// POST /api/agent/remediation/autopilot
// Body: { incidentType?: string, approvalMode?: "manual"|"auto", execute?: boolean, maxRiskScore?: number }
router.post('/remediation/autopilot', async (req, res, next) => {
  const {
    incidentType = 'aws-lambda-throttle',
    approvalMode = 'manual',
    execute = false,
    maxRiskScore = 60,
    approvalToken = '',
  } = req.body || {};

  const activeSpan = trace.getActiveSpan();
  if (activeSpan) {
    activeSpan.setAttributes({
      'incident.type': incidentType,
      'remediation.approval.mode': approvalMode,
      'remediation.execute.requested': Boolean(execute),
    });
  }

  try {
    const result = await runRemediationAutopilot({
      incidentType,
      approvalMode,
      execute: Boolean(execute),
      maxRiskScore: Number(maxRiskScore),
      approvalToken,
    });

    return res.json({
      requestId: req.requestId,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
});

function inferIncidentTypeFromAlert(payload) {
  const text = JSON.stringify(payload || {}).toLowerCase();

  if (text.includes('ec2') || text.includes('instance') || text.includes('webapp') || text.includes('5xx')) {
    return 'ec2-webapp-unhealthy';
  }
  if (text.includes('lambda') || text.includes('throttle')) {
    return 'aws-lambda-throttle';
  }
  if (text.includes('ecs') || text.includes('memory') || text.includes('restart')) {
    return 'ecs-memory-leak';
  }
  if (text.includes('rds') || text.includes('database') || text.includes('connection')) {
    return 'rds-connection-storm';
  }

  return 'aws-lambda-throttle';
}

// POST /api/agent/remediation/alert
// Generic SigNoz/Alertmanager webhook entrypoint. Defaults to dry-run.
router.post('/remediation/alert', async (req, res, next) => {
  const payload = req.body || {};
  const incidentType = payload.incidentType || inferIncidentTypeFromAlert(payload);

  try {
    const result = await runRemediationAutopilot({
      incidentType,
      approvalMode: payload.approvalMode || 'manual',
      execute: Boolean(payload.execute),
      maxRiskScore: Number(payload.maxRiskScore || 60),
      approvalToken: payload.approvalToken || '',
    });

    return res.json({
      requestId: req.requestId,
      source: 'alert-webhook',
      inferredIncidentType: incidentType,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/agent/demo ──────────────────────────────────────────────────
// Convenience endpoint for demos: pre-fills a realistic task and delegates
// directly to runInvestigation (avoids mutating read-only req.path).
router.post('/demo', (req, res, next) => {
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

  return runInvestigation(req, res, next);
});

module.exports = router;
