'use strict';
/**
 * tools.js — AI Agent Tools (Instrumented Mock Microservices)
 *
 * Each tool is wrapped in its own OpenTelemetry span with rich attributes.
 * Intentional failure points are engineered to produce observable signals.
 *
 * ┌──────────────────────┬──────────────────────────────────┬────────────────────────────────────────┐
 * │ Tool                 │ Trigger                          │ Engineered Behavior                    │
 * ├──────────────────────┼──────────────────────────────────┼────────────────────────────────────────┤
 * │ fetchCustomerData    │ always                           │ Reliable, 50-200ms realistic latency   │
 * │ calculateRefund      │ "complex" in input               │ 8s latency spike (SLA breach)          │
 * │ processPayment       │ random 30%                       │ 503 Service Unavailable                │
 * │ processPayment       │ random 5%                        │ 429 Too Many Requests                  │
 * │ querySignozTraces    │ always                           │ Queries SigNoz API (meta-observability)│
 * │ getSystemMetrics     │ always                           │ Returns system CPU and memory metrics  │
 * └──────────────────────┴──────────────────────────────────┴────────────────────────────────────────┘
 */

const { trace, SpanStatusCode, context } = require('@opentelemetry/api');
const logger = require('../logger');
const { recordToolCall } = require('../metrics');
const axios = require('axios');
const os = require('os'); // Added for system metrics

const tracer = trace.getTracer('sre-copilot-tools', '1.0.0');

// ── Utility: sleep ─────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Utility: random between min and max ───────────────────────────────────
const randomBetween = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// ── Utility: wrap a function in a named span ──────────────────────────────
async function withSpan(spanName, attributes, fn) {
  return tracer.startActiveSpan(spanName, { attributes }, async (span) => {
    const start = Date.now();
    let success = true;
    let errorCode = null;

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      success = false;
      errorCode = err.statusCode || err.code || 'unknown';

      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });

      logger.error('Tool execution failed', {
        tool: spanName,
        error: err.message,
        errorCode,
        stack: err.stack,
      });

      throw err;
    } finally {
      const durationMs = Date.now() - start;

      span.setAttribute('tool.duration.ms', durationMs);
      span.setAttribute('tool.success', success);
      if (errorCode) span.setAttribute('tool.error.code', String(errorCode));

      recordToolCall({ toolName: spanName, durationMs, success, errorCode });
      span.end();
    }
  });
}

// =============================================================================
// TOOL 1: fetchCustomerData — Simulated DB Query (Fast, Reliable)
// =============================================================================
async function fetchCustomerData(customerId) {
  return withSpan(
    'tool.fetchCustomerData',
    {
      'tool.name':         'fetchCustomerData',
      'db.system':         'postgresql',
      'db.operation':      'SELECT',
      'db.statement':      `SELECT * FROM customers WHERE id = '${customerId}'`,
      'customer.id':       customerId,
    },
    async (span) => {
      // Realistic DB latency: 50–200ms
      const latency = randomBetween(50, 200);
      await sleep(latency);

      const tiers = ['standard', 'premium', 'enterprise'];
      const tier = tiers[randomBetween(0, 2)];

      const customer = {
        id:           customerId,
        name:         `Customer ${customerId.slice(-4)}`,
        email:        `user-${customerId.slice(-4)}@example.com`,
        tier,
        accountBalance: randomBetween(100, 10000),
        joinedAt:     new Date(Date.now() - randomBetween(30, 1000) * 24 * 3600 * 1000).toISOString(),
      };

      span.setAttributes({
        'customer.tier':           tier,
        'customer.account.balance': customer.accountBalance,
        'db.rows.returned':        1,
        'db.latency.ms':           latency,
      });

      logger.info('Customer data fetched', { customerId, tier, latencyMs: latency });

      return customer;
    }
  );
}

// =============================================================================
// TOOL 2: calculateRefund — Business Logic (SLOW on "complex" keyword)
// =============================================================================
async function calculateRefund(customerId, amount, reason) {
  return withSpan(
    'tool.calculateRefund',
    {
      'tool.name':       'calculateRefund',
      'customer.id':     customerId,
      'refund.amount':   amount,
      'refund.reason':   reason,
    },
    async (span) => {
      // ── INTENTIONAL BUG 1: "complex" triggers 8s latency spike ──────────
      const isComplex = reason && reason.toLowerCase().includes('complex');

      if (isComplex) {
        logger.warn('Complex refund detected — triggering latency spike', {
          customerId,
          amount,
          reason,
          engineeredBug: 'latency-spike-8s',
        });
        span.setAttribute('refund.complexity', 'complex');
        span.setAttribute('engineered.bug', 'latency-spike');
        await sleep(8000); // 8 second spike
      } else {
        span.setAttribute('refund.complexity', 'simple');
        await sleep(randomBetween(80, 300));
      }

      // ── INTENTIONAL BUG 2: Concurrent requests > 5 → stale data ─────────
      // (tracked via shared counter in orchestrator, passed as flag)
      const refundId = `REF-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const approved = amount <= 500;
      const refundedAmount = approved ? amount : amount * 0.5;

      span.setAttributes({
        'refund.id':         refundId,
        'refund.approved':   approved,
        'refund.amount.out': refundedAmount,
      });

      logger.info('Refund calculated', { refundId, approved, refundedAmount, isComplex });

      return {
        refundId,
        approved,
        refundedAmount,
        message: approved
          ? `Refund of $${refundedAmount} approved`
          : `Partial refund of $${refundedAmount} approved (original: $${amount})`,
      };
    }
  );
}

// =============================================================================
// TOOL 3: processPayment — 3rd-Party API (30% 503 | 5% 429 error rate)
// =============================================================================
async function processPayment(customerId, amount, currency = 'USD') {
  return withSpan(
    'tool.processPayment',
    {
      'tool.name':           'processPayment',
      'customer.id':         customerId,
      'payment.amount':      amount,
      'payment.currency':    currency,
      'http.url':            'https://payments.internal/v1/charge',
      'http.method':         'POST',
    },
    async (span) => {
      await sleep(randomBetween(100, 400)); // realistic API call latency

      const roll = Math.random();

      // ── INTENTIONAL BUG 3a: 30% 503 Service Unavailable ────────────────
      if (roll < 0.30) {
        const err = new Error('Payment gateway unavailable');
        err.statusCode = 503;
        err.provider = 'stripe-mock';
        span.setAttribute('http.status_code', 503);
        span.setAttribute('payment.provider', 'stripe-mock');
        span.setAttribute('engineered.bug', '503-random');
        throw err;
      }

      // ── INTENTIONAL BUG 3b: 5% 429 Rate Limit ───────────────────────────
      if (roll < 0.35) {
        const err = new Error('Payment gateway rate limit exceeded');
        err.statusCode = 429;
        err.retryAfter = 30;
        span.setAttribute('http.status_code', 429);
        span.setAttribute('payment.retry.after', 30);
        span.setAttribute('engineered.bug', '429-rate-limit');
        throw err;
      }

      // ── Success path ─────────────────────────────────────────────────────
      const transactionId = `TXN-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

      span.setAttributes({
        'http.status_code':     200,
        'payment.transaction.id': transactionId,
        'payment.provider':     'stripe-mock',
        'payment.status':       'succeeded',
      });

      logger.info('Payment processed successfully', { customerId, amount, currency, transactionId });

      return {
        transactionId,
        status:    'succeeded',
        amount,
        currency,
        processedAt: new Date().toISOString(),
      };
    }
  );
}

// =============================================================================
// TOOL 4: querySignozTraces — Meta-Observability (Agent queries itself!)
// =============================================================================
async function querySignozTraces(serviceName, timeRangeMinutes = 15) {
  return withSpan(
    'tool.querySignozTraces',
    {
      'tool.name':           'querySignozTraces',
      'signoz.service':      serviceName,
      'signoz.time.range':   timeRangeMinutes,
    },
    async (span) => {
      const baseUrl = process.env.SIGNOZ_API_URL || 'http://localhost:8085';
      const end   = Date.now();
      const start = end - timeRangeMinutes * 60 * 1000;

      try {
        // Query SigNoz for error spans in the target service
        const response = await axios.get(`${baseUrl}/api/v1/services/top_level_operations`, {
          params: { service: serviceName, start, end },
          timeout: 5000,
        });

        const operations = response.data?.data || [];

        span.setAttributes({
          'signoz.operations.count': operations.length,
          'signoz.query.success':    true,
        });

        logger.info('SigNoz traces queried successfully', { serviceName, operationCount: operations.length });

        return {
          service: serviceName,
          timeRangeMinutes,
          operations,
          queryUrl: `${baseUrl}/api/v1/services/top_level_operations`,
          message: `Found ${operations.length} operations in the last ${timeRangeMinutes} minutes`,
        };
      } catch (err) {
        // Graceful degradation: if SigNoz API is unavailable, return mock data
        span.setAttribute('signoz.query.success', false);
        span.setAttribute('signoz.query.fallback', true);

        logger.warn('SigNoz API query failed — using mock data', { error: err.message });

        return {
          service: serviceName,
          timeRangeMinutes,
          operations: [
            { name: '/api/agent/investigate', errorRate: 0.30, avgLatencyMs: 2400 },
            { name: '/health',                errorRate: 0.00, avgLatencyMs: 5 },
          ],
          fallback: true,
          message: `SigNoz API unavailable. Showing mock data for ${serviceName}`,
        };
      }
    }
  );
}

// =============================================================================
// TOOL 5: getSystemMetrics — System CPU and Memory Metrics
// =============================================================================
async function getSystemMetrics() {
  return withSpan(
    'tool.getSystemMetrics',
    {
      'tool.name': 'getSystemMetrics',
    },
    async (span) => {
      try {
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const loadavg = os.loadavg();

        const metrics = {
          memory: {
            totalMb: Math.round(totalMem / 1024 / 1024),
            freeMb: Math.round(freeMem / 1024 / 1024),
            usedMb: Math.round(usedMem / 1024 / 1024),
            usagePercent: Math.round((usedMem / totalMem) * 100)
          },
          cpu: {
            loadavg: loadavg // [1min, 5min, 15min]
          }
        };

        span.setAttributes({
          'system.memory.totalMb': metrics.memory.totalMb,
          'system.memory.usedMb': metrics.memory.usedMb,
          'system.memory.freeMb': metrics.memory.freeMb,
          'system.memory.usagePercent': metrics.memory.usagePercent,
          'system.cpu.loadavg1m': metrics.cpu.loadavg[0],
          'system.cpu.loadavg5m': metrics.cpu.loadavg[1],
          'system.cpu.loadavg15m': metrics.cpu.loadavg[2]
        });

        return metrics;
      } catch (err) {
        // If there's an error, we still want to record the span as error and throw.
        throw err;
      }
    }
  );
}

// ── Tool definitions for OpenAI function calling ──────────────────────────
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'fetchCustomerData',
      description: 'Fetch customer profile and account data from the database. Fast and reliable.',
      parameters: {
        type: 'object',
        properties: {
          customerId: { type: 'string', description: 'The unique customer identifier (UUID)' },
        },
        required: ['customerId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculateRefund',
      description: 'Calculate the refund amount for a customer order based on business rules.',
      parameters: {
        type: 'object',
        properties: {
          customerId: { type: 'string', description: 'Customer ID' },
          amount:     { type: 'number', description: 'Requested refund amount in USD' },
          reason:     { type: 'string', description: 'Reason for the refund request' },
        },
        required: ['customerId', 'amount', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'processPayment',
      description: 'Process a payment charge via the third-party payment gateway.',
      parameters: {
        type: 'object',
        properties: {
          customerId: { type: 'string', description: 'Customer ID' },
          amount:     { type: 'number', description: 'Amount to charge in USD' },
          currency:   { type: 'string', description: 'Currency code (default: USD)', default: 'USD' },
        },
        required: ['customerId', 'amount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'querySignozTraces',
      description: 'Query SigNoz to inspect recent traces and error rates for a service. Use this to diagnose issues.',
      parameters: {
        type: 'object',
        properties: {
          serviceName:       { type: 'string', description: 'The service name to query' },
          timeRangeMinutes:  { type: 'number', description: 'How many minutes back to look (default: 15)', default: 15 },
        },
        required: ['serviceName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getSystemMetrics',
      description: 'Get current system CPU and memory metrics for the host/container. Returns memory usage (total, free, used, percent) and CPU load averages (1, 5, 15 min).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
];

// ── Dispatch table: tool name → function ──────────────────────────────────
const TOOL_FUNCTIONS = {
  fetchCustomerData,
  calculateRefund,
  processPayment,
  querySignozTraces,
  getSystemMetrics,
};

module.exports = {
  TOOL_DEFINITIONS,
  TOOL_FUNCTIONS,
  fetchCustomerData,
  calculateRefund,
  processPayment,
  querySignozTraces,
  getSystemMetrics,
};