'use strict';
/**
 * orchestrator.js — LLM Agent Loop with Full OTel Instrumentation
 *
 * Implements a ReAct-style tool-calling loop:
 *  1. Send user task + tools to OpenAI
 *  2. LLM decides which tool to call
 *  3. Execute tool, capture result + telemetry
 *  4. Feed result back to LLM
 *  5. Repeat until LLM signals completion (no more tool calls)
 *
 * Every iteration creates a rich nested trace in SigNoz:
 *   POST /api/agent/investigate
 *     └── agent.run
 *           ├── agent.llm.call (iteration 1)
 *           │     └── tool.fetchCustomerData
 *           ├── agent.llm.call (iteration 2)
 *           │     └── tool.calculateRefund
 *           └── agent.llm.call (iteration 3)
 *                 └── tool.processPayment  ← ERROR SPAN HERE
 */

const OpenAI = require('openai');
const { trace, SpanStatusCode } = require('@opentelemetry/api');
const logger = require('../logger');
const { recordLLMCall } = require('../metrics');
const { TOOL_DEFINITIONS, TOOL_FUNCTIONS } = require('./tools');

const tracer = trace.getTracer('sre-copilot-orchestrator', '1.0.0');

// ── OpenAI client ─────────────────────────────────────────────────────────
let openai;
function getOpenAI() {
  if (!openai) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openai;
}

// ── Cost estimation ───────────────────────────────────────────────────────
function estimateCostUSD(promptTokens, completionTokens, model) {
  // GPT-4o: $5 / 1M input, $15 / 1M output (approximate)
  const rates = { 'gpt-4o': { input: 5, output: 15 }, default: { input: 3, output: 10 } };
  const rate = rates[model] || rates.default;
  return (promptTokens / 1_000_000) * rate.input + (completionTokens / 1_000_000) * rate.output;
}

// =============================================================================
// Main Agent Runner
// =============================================================================
async function runAgent({ taskId, task, requestId }) {
  const model = process.env.OPENAI_MODEL || 'gpt-4o';
  const MAX_ITERATIONS = 8;

  return tracer.startActiveSpan('agent.run', {
    attributes: {
      'agent.task.id':     taskId,
      'agent.request.id':  requestId,
      'agent.model':       model,
      'agent.max.iter':    MAX_ITERATIONS,
      'agent.task.length': task.length,
    },
  }, async (agentSpan) => {
    const steps = [];
    let iteration = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalCostUSD = 0;

    // ── INTENTIONAL BUG 4: Long input causes malformed tool params ────────
    const isLongInput = task.length > 500;
    if (isLongInput) {
      agentSpan.setAttribute('agent.anomaly', 'long-input-detected');
      agentSpan.setAttribute('engineered.bug', 'potential-hallucination');
      logger.warn('Long input detected — agent may hallucinate tool parameters', {
        taskLength: task.length,
        taskId,
      });
    }

    const messages = [
      {
        role: 'system',
        content: `You are an SRE Copilot AI assistant. You help engineers investigate production incidents
by calling available tools to gather data. Always:
1. Start by fetching relevant customer data if a customer ID is mentioned.
2. Use querySignozTraces to check system health when there are performance complaints.
3. Be precise and methodical. Call one tool at a time.
4. After all data is gathered, provide a clear root cause analysis.

Current time: ${new Date().toISOString()}
Task ID: ${taskId}`,
      },
      {
        role: 'user',
        content: isLongInput ? task.slice(0, 500) : task, // truncate on long input = hallucination trigger
      },
    ];

    try {
      while (iteration < MAX_ITERATIONS) {
        iteration++;

        // ── LLM Call span ──────────────────────────────────────────────────
        const llmResult = await tracer.startActiveSpan(`agent.llm.call`, {
          attributes: {
            'ai.model.name':      model,
            'agent.iteration':    iteration,
            'ai.messages.count':  messages.length,
          },
        }, async (llmSpan) => {
          const llmStart = Date.now();

          let response;
          try {
            response = await getOpenAI().chat.completions.create({
              model,
              messages,
              tools: TOOL_DEFINITIONS,
              tool_choice: 'auto',
              temperature: 0.1,
            });
          } catch (openAIErr) {
            llmSpan.recordException(openAIErr);
            llmSpan.setStatus({ code: SpanStatusCode.ERROR, message: openAIErr.message });
            llmSpan.setAttribute('ai.error.type', 'api_error');
            throw openAIErr;
          }

          const llmDuration = Date.now() - llmStart;
          const usage = response.usage || {};
          const choice = response.choices[0];
          const finishReason = choice.finish_reason;

          // ── Capture LLM attributes on span ────────────────────────────
          const cost = estimateCostUSD(usage.prompt_tokens || 0, usage.completion_tokens || 0, model);
          totalPromptTokens     += usage.prompt_tokens || 0;
          totalCompletionTokens += usage.completion_tokens || 0;
          totalCostUSD          += cost;

          llmSpan.setAttributes({
            'ai.model.name':            model,
            'ai.prompt.tokens':         usage.prompt_tokens || 0,
            'ai.completion.tokens':     usage.completion_tokens || 0,
            'ai.total.tokens':          (usage.prompt_tokens || 0) + (usage.completion_tokens || 0),
            'ai.estimated.cost.usd':    Number(cost.toFixed(6)),
            'ai.response.finish.reason': finishReason,
            'ai.response.latency.ms':   llmDuration,
          });

          recordLLMCall({
            durationMs:       llmDuration,
            promptTokens:     usage.prompt_tokens || 0,
            completionTokens: usage.completion_tokens || 0,
            model,
          });

          logger.info('LLM call completed', {
            iteration,
            finishReason,
            promptTokens:     usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            latencyMs:        llmDuration,
            costUSD:          cost.toFixed(6),
          });

          llmSpan.setStatus({ code: SpanStatusCode.OK });
          llmSpan.end();

          return { choice, finishReason };
        });

        const { choice, finishReason } = llmResult;
        const assistantMessage = choice.message;
        messages.push(assistantMessage);

        // ── Done: no more tool calls ───────────────────────────────────────
        if (finishReason === 'stop' || !assistantMessage.tool_calls?.length) {
          agentSpan.setAttribute('agent.iterations.total', iteration);
          agentSpan.setAttribute('agent.completion.reason', 'finished');

          steps.push({
            type:    'final_answer',
            content: assistantMessage.content,
          });
          break;
        }

        // ── Execute each tool call ─────────────────────────────────────────
        for (const toolCall of assistantMessage.tool_calls) {
          const toolName = toolCall.function.name;
          const toolFn   = TOOL_FUNCTIONS[toolName];

          let toolArgs;
          try {
            toolArgs = JSON.parse(toolCall.function.arguments);
          } catch (parseErr) {
            // JSON parse failure = hallucination scenario
            logger.error('Tool argument parse failure (hallucination)', {
              toolName,
              rawArgs:       toolCall.function.arguments,
              parseError:    parseErr.message,
              engineeredBug: 'hallucination',
            });
            agentSpan.setAttribute('agent.hallucination.detected', true);
            toolArgs = {};
          }

          let toolResult;
          let toolError = null;

          try {
            toolResult = await toolFn(...Object.values(toolArgs));
          } catch (toolErr) {
            toolError  = toolErr;
            toolResult = { error: toolErr.message, statusCode: toolErr.statusCode };
          }

          steps.push({
            type:    'tool_call',
            tool:    toolName,
            args:    toolArgs,
            result:  toolResult,
            error:   toolError?.message,
          });

          // Feed result back to LLM
          messages.push({
            role:         'tool',
            tool_call_id: toolCall.id,
            content:      JSON.stringify(toolResult),
          });
        }
      }

      // ── Aggregate span attributes ──────────────────────────────────────
      agentSpan.setAttributes({
        'agent.total.prompt.tokens':     totalPromptTokens,
        'agent.total.completion.tokens': totalCompletionTokens,
        'agent.total.cost.usd':          Number(totalCostUSD.toFixed(6)),
        'agent.steps.count':             steps.length,
      });
      agentSpan.setStatus({ code: SpanStatusCode.OK });

      const finalStep  = steps.find((s) => s.type === 'final_answer');
      const finalAnswer = finalStep?.content || 'Agent completed without a final answer.';

      logger.info('Agent run completed', {
        taskId,
        iterations:     iteration,
        steps:          steps.length,
        totalCostUSD:   totalCostUSD.toFixed(6),
        totalTokens:    totalPromptTokens + totalCompletionTokens,
      });

      return {
        taskId,
        answer:          finalAnswer,
        steps,
        iterations:      iteration,
        totalTokens:     totalPromptTokens + totalCompletionTokens,
        estimatedCostUSD: Number(totalCostUSD.toFixed(6)),
      };

    } catch (err) {
      agentSpan.recordException(err);
      agentSpan.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      logger.error('Agent run failed', { taskId, error: err.message, stack: err.stack });
      throw err;
    } finally {
      agentSpan.end();
    }
  });
}

module.exports = { runAgent };
