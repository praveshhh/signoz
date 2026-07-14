'use strict';
/**
 * metrics.js — Custom OpenTelemetry Metrics
 *
 * Defines application-level metrics that feed Track 02 dashboard panels:
 *  - llm.request.duration   (histogram) — LLM latency distribution
 *  - llm.token.usage        (counter)   — Total tokens consumed
 *  - llm.cost.total         (counter)   — Estimated $ cost
 *  - agent.tool.calls       (counter)   — Tool invocations by name
 *  - agent.tool.errors      (counter)   — Tool errors by name + error code
 *  - agent.tool.duration    (histogram) — Per-tool latency
 *  - http.active.requests   (gauge)     — In-flight HTTP requests
 */

const { metrics } = require('@opentelemetry/api');

const meter = metrics.getMeter('sre-copilot', '1.0.0');

// ── LLM Metrics ───────────────────────────────────────────────────────────
const llmRequestDuration = meter.createHistogram('llm.request.duration', {
  description: 'Duration of LLM API calls in milliseconds',
  unit: 'ms',
  boundaries: [100, 250, 500, 1000, 2000, 5000, 10000],
});

const llmTokenCounter = meter.createCounter('llm.token.usage', {
  description: 'Total tokens consumed by LLM calls',
  unit: 'tokens',
});

const llmCostCounter = meter.createCounter('llm.cost.total', {
  description: 'Estimated cost in USD × 10000 (integer-safe)',
  unit: 'microdollar',
});

// ── Agent / Tool Metrics ──────────────────────────────────────────────────
const toolCallCounter = meter.createCounter('agent.tool.calls', {
  description: 'Number of tool invocations by the agent',
});

const toolErrorCounter = meter.createCounter('agent.tool.errors', {
  description: 'Number of tool errors, labelled by tool name and error code',
});

const toolDuration = meter.createHistogram('agent.tool.duration', {
  description: 'Duration of individual tool calls in milliseconds',
  unit: 'ms',
  boundaries: [10, 50, 100, 250, 500, 1000, 2000, 5000, 10000],
});

// ── HTTP Metrics ──────────────────────────────────────────────────────────
const activeRequests = meter.createUpDownCounter('http.active.requests', {
  description: 'Number of in-flight HTTP requests',
});

// ── Helper functions used by the agent ───────────────────────────────────

/**
 * Records an LLM call: latency + token usage + cost
 */
function recordLLMCall({ durationMs, promptTokens, completionTokens, model }) {
  const totalTokens = promptTokens + completionTokens;

  // GPT-4o pricing (July 2026 approx):
  // Input: $5 / 1M tokens | Output: $15 / 1M tokens
  const inputCostMicro  = Math.round((promptTokens     / 1_000_000) * 5  * 10_000);
  const outputCostMicro = Math.round((completionTokens / 1_000_000) * 15 * 10_000);

  const attrs = { 'ai.model.name': model || 'gpt-4o' };

  llmRequestDuration.record(durationMs, attrs);
  llmTokenCounter.add(promptTokens,     { ...attrs, 'token.type': 'prompt' });
  llmTokenCounter.add(completionTokens, { ...attrs, 'token.type': 'completion' });
  llmCostCounter.add(inputCostMicro + outputCostMicro, attrs);

  return {
    totalTokens,
    estimatedCostUSD: (inputCostMicro + outputCostMicro) / 10_000,
  };
}

/**
 * Records a tool invocation result
 */
function recordToolCall({ toolName, durationMs, success, errorCode }) {
  const attrs = { 'tool.name': toolName };

  toolCallCounter.add(1, attrs);
  toolDuration.record(durationMs, attrs);

  if (!success) {
    toolErrorCounter.add(1, { ...attrs, 'error.code': String(errorCode || 'unknown') });
  }
}

module.exports = {
  // Instruments
  llmRequestDuration,
  llmTokenCounter,
  llmCostCounter,
  toolCallCounter,
  toolErrorCounter,
  toolDuration,
  activeRequests,
  // Helpers
  recordLLMCall,
  recordToolCall,
};
