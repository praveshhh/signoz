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

function generateMockResponse({ task, iteration }) {
  const t = (task || '').toLowerCase();
  
  if (t.includes('payment') || t.includes('cus-1234') || t.includes('refund')) {
    if (iteration === 1) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: 'I need to fetch customer profile data to inspect their account status.',
            tool_calls: [{
              id: 'call_mock_1_fetch',
              type: 'function',
              function: { name: 'fetchCustomerData', arguments: JSON.stringify({ customerId: 'CUS-1234' }) }
            }]
          }
        }],
        usage: { prompt_tokens: 280, completion_tokens: 45 }
      };
    } else if (iteration === 2) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: 'I will process a payment charge query to verify transaction logs.',
            tool_calls: [{
              id: 'call_mock_1_pay',
              type: 'function',
              function: { name: 'processPayment', arguments: JSON.stringify({ customerId: 'CUS-1234', amount: 250 }) }
            }]
          }
        }],
        usage: { prompt_tokens: 350, completion_tokens: 40 }
      };
    } else {
      return {
        choices: [{
          finish_reason: 'stop',
          message: {
            content: 'Investigation complete. Stripe payment gateway failed with a HTTP 503 Bad Gateway error for customer CUS-1234. Recommended Action: Alert Stripe integration provider.',
            tool_calls: []
          }
        }],
        usage: { prompt_tokens: 420, completion_tokens: 65 }
      };
    }
  }
  
  if (t.includes('complex') || t.includes('cus-5678')) {
    if (iteration === 1) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: 'I will check CUS-5678 profile details to analyze their status.',
            tool_calls: [{
              id: 'call_mock_2_fetch',
              type: 'function',
              function: { name: 'fetchCustomerData', arguments: JSON.stringify({ customerId: 'CUS-5678' }) }
            }]
          }
        }],
        usage: { prompt_tokens: 290, completion_tokens: 42 }
      };
    } else if (iteration === 2) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: 'Calculating complex refund rules with latency-spike.',
            tool_calls: [{
              id: 'call_mock_2_refund',
              type: 'function',
              function: { name: 'calculateRefund', arguments: JSON.stringify({ customerId: 'CUS-5678', amount: 899, reason: 'complex situation' }) }
            }]
          }
        }],
        usage: { prompt_tokens: 380, completion_tokens: 45 }
      };
    } else {
      return {
        choices: [{
          finish_reason: 'stop',
          message: {
            content: 'Investigation complete. Refund calculated successfully for customer CUS-5678. Note: calculateRefund tool encountered an 8-second delay.',
            tool_calls: []
          }
        }],
        usage: { prompt_tokens: 450, completion_tokens: 60 }
      };
    }
  }

  if (t.includes('traces') || t.includes('failing') || t.includes('sre-copilot')) {
    if (iteration === 1) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: 'I will query recent traces for the SRE Copilot service.',
            tool_calls: [{
              id: 'call_mock_3_traces',
              type: 'function',
              function: { name: 'querySignozTraces', arguments: JSON.stringify({ serviceName: 'sre-copilot' }) }
            }]
          }
        }],
        usage: { prompt_tokens: 270, completion_tokens: 38 }
      };
    } else {
      return {
        choices: [{
          finish_reason: 'stop',
          message: {
            content: 'Investigation complete. Found 2 failing operations in the last 15 minutes. `/api/agent/investigate` has a high error rate.',
            tool_calls: []
          }
        }],
        usage: { prompt_tokens: 390, completion_tokens: 55 }
      };
    }
  }

  // Default: system metrics (normal load scenario)
  if (iteration === 1) {
    return {
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          content: 'Let me query system metrics to check CPU/Memory utilization.',
          tool_calls: [{
            id: 'call_mock_4_metrics',
            type: 'function',
            function: { name: 'getSystemMetrics', arguments: JSON.stringify({}) }
          }]
        }
      }],
      usage: { prompt_tokens: 250, completion_tokens: 35 }
    };
  } else {
    return {
      choices: [{
        finish_reason: 'stop',
        message: {
          content: 'System resource check complete. Memory utilization is at 80% and CPU load averages are stable. Host is healthy.',
          tool_calls: []
        }
      }],
      usage: { prompt_tokens: 350, completion_tokens: 50 }
    };
  }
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
          const isMockMode = !process.env.OPENAI_API_KEY || 
                             process.env.OPENAI_API_KEY.includes('YOUR_KEY') || 
                             process.env.OPENAI_API_KEY.includes('6R_C8') ||
                             process.env.MOCK_AGENT === 'true';

          if (isMockMode) {
            // Wait a realistic latency (e.g. 500ms)
            await new Promise(r => setTimeout(r, 500));
            response = generateMockResponse({ task, iteration });
          } else {
            try {
              response = await getOpenAI().chat.completions.create({
                model,
                messages,
                tools: TOOL_DEFINITIONS,
                tool_choice: 'auto',
                temperature: 0.1,
              });
            } catch (openAIErr) {
              if (openAIErr.status === 429 || openAIErr.message.includes('quota') || openAIErr.message.includes('ApiKey')) {
                logger.warn('OpenAI rate limit hit — falling back to mock SRE logic simulation', { error: openAIErr.message });
                response = generateMockResponse({ task, iteration });
              } else {
                llmSpan.recordException(openAIErr);
                llmSpan.setStatus({ code: SpanStatusCode.ERROR, message: openAIErr.message });
                llmSpan.setAttribute('ai.error.type', 'api_error');
                throw openAIErr;
              }
            }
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
