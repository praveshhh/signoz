# Why Your AI Agents Are Broken In Production (And How to Fix It)
## A Deep Dive into Observable AI Systems with SigNoz

**Author:** Your Name | **Date:** July 15, 2026 | **Reading Time:** 12 mins | **Category:** AI, Observability, DevOps

---

## TL;DR

Your AI agent works perfectly in your notebook. It calls the right tools, processes responses correctly, and generates accurate outputs. Then you deploy it.

Three days later at 2 AM, it starts calling the wrong tool. Your monitoring says "requests are slow." Your logs say "something failed." But **where exactly** did it break, **why** did it break, and **how much** did it cost you?

This is why observability matters for AI systems more than it ever has. And this is the story of how we built an AI agent that we could actually trust in production.

---

## The Problem: AI Systems Are Black Boxes

When a traditional web application breaks, you have:
- **Metrics**: CPU, memory, latency, error rates
- **Logs**: Structured events from every layer  
- **Traces**: Request flow through all services

When an AI system breaks, you have:
- A confused product manager wondering why the chatbot is calling the refund API when users ask for weather
- A spike in error rates
- Expensive token costs with no idea why
- A trace that says "called OpenAI" → "got response" → "error"

**But what actually happened inside the agent's decision loop?**

That's the gap this post addresses.

---

## The Architecture: SRE Copilot with End-to-End Observability

We built an autonomous SRE agent that:
1. **Takes production incidents** as natural language ("latency spike on the payment service")
2. **Calls multiple tools** (metrics queries, log searches, AWS API calls)
3. **Makes remediation decisions** (should I restart the service? Or is this expected?)
4. **Executes actions** (with approval gates and risk scoring)

And we instrumented every single step with **OpenTelemetry**.

### The Key Insight

> **A metric shows you're bleeding. A trace shows you where. A log shows you why.**

For AI systems, you also need:
- **Tool execution spans** (which tools did the agent call, and how long did each take?)
- **LLM decision spans** (what context did we give to the model, and what did it choose?)
- **Cost tracking** (how many tokens, and how much did it cost in USD?)
- **Remediation risk scores** (how confident are we in this automated action?)

---

## Building Observability Into Your AI System

### 1. Instrument LLM Calls as Spans

```javascript
const span = tracer.startSpan('llm_call', {
  attributes: {
    'ai.model': 'gpt-4o',
    'ai.tokens.prompt': promptTokens,
    'ai.tokens.completion': completionTokens,
    'ai.cost.usd': estimatedCost,
  },
});

const response = await openai.chat.completions.create(/*...*/);

recordLLMCall({
  durationMs: Date.now() - startTime,
  promptTokens: response.usage.prompt_tokens,
  completionTokens: response.usage.completion_tokens,
  model: 'gpt-4o',
});

span.end();
```

**Why this matters:**
- Track LLM latency spikes (is OpenAI slow, or is our prompt too long?)
- Monitor token usage trends (are we using more tokens over time?)
- Calculate cost per decision (is this agent economically viable?)

### 2. Span Each Tool Invocation

```javascript
const toolSpan = tracer.startSpan('tool_call', {
  attributes: {
    'tool.name': 'query_metrics',
    'tool.input': metricsQuery,
  },
});

try {
  const result = await callTool(toolName, input);
  toolSpan.addEvent('tool_success', { 'result.size': JSON.stringify(result).length });
  
  recordToolCall({
    toolName,
    durationMs: Date.now() - startTime,
    success: true,
  });
} catch (err) {
  toolSpan.recordException(err);
  recordToolCall({
    toolName,
    durationMs: Date.now() - startTime,
    success: false,
    errorCode: err.code,
  });
}

toolSpan.end();
```

**Why this matters:**
- **Identify slow tools** (which integration is the bottleneck?)
- **Catch tool failures** (did the API call fail, or did we send bad parameters?)
- **Measure tool error rates** (which tool fails 10% of the time?)

### 3. Link Traces to Decisions

```javascript
const span = trace.getActiveSpan();
span.addEvent('agent_decision', {
  'decision.type': 'restart_service',
  'decision.confidence': confidenceScore,
  'decision.risk_level': riskScore,
  'traces_considered': traceIds.join(','),
  'logs_considered': logCount,
});
```

This creates a breadcrumb: when someone asks "why did the agent restart the service at 2 AM?", you can jump from the decision span → to the traces that influenced it → to the logs that convinced the LLM.

### 4. Track Cost as a Business Metric

```javascript
const span = trace.getActiveSpan();
span.setAttribute('ai.cost.usd', 0.0234);

// Also record it as a metric for dashboards
costCounter.add(estimatedCostUSD, {
  'model': 'gpt-4o',
  'agent': 'sre-copilot',
});
```

This transforms observability from "What broke?" to "How much did we spend fixing it?"

---

## The Dashboard That Actually Tells You What's Happening

Traditional dashboards show:
- **Latency graph** (goes up, means slow, ???)
- **Error rate** (goes up, means broken, ???)

Our SigNoz dashboard shows:

### Panel 1: LLM Latency Trend
**What it answers:** "Is the agent getting slower, and when did it start?"

You see the exact moment OpenAI's API started taking 5 seconds instead of 1 second. You can correlate it with external events (OpenAI outage status page, your prompt length changes, etc.).

### Panel 2: Error Rate by Tool
**What it answers:** "Which specific tool is failing?"

Instead of "5% of agent requests fail," you see:
- "query_metrics tool: 0.1% failure"
- "restart_service tool: 5% failure" ← **THIS IS THE PROBLEM**
- "query_logs tool: 0% failure"

### Panel 3: Token Cost Burn Rate
**What it answers:** "Are we accidentally spamming the LLM API?"

Shows USD per minute. If it spikes from $0.01/min to $1/min, you know something is generating huge prompts. You can drill into the traces to see what changed.

### Panel 4: Risk Score Gauge
**What it answers:** "Is the agent confident enough to auto-execute, or should we require approval?"

Risk scores < 30 = "execute immediately without human" ✅
Risk scores 30-70 = "execute but log for audit" ⚠️
Risk scores > 70 = "require explicit approval" 🛑

### Panel 5: MTTR Saved by Automation
**What it answers:** "Is the ROI on this agent positive?"

Tracks minutes of downtime the agent saved. Answers the CFO question: "Why did we spend $X on this AI system?"

---

## Deploying Observable AI: Self-Hosted SigNoz Setup

### Prerequisites
- Docker & Docker Compose
- Node.js 18+
- AWS credentials (if testing real AWS integrations)

### 1. Start SigNoz Backend

```bash
docker compose up -d

# Wait for services to be healthy
docker compose ps
```

### 2. Start the SRE Copilot Agent

```bash
npm install
node --require ./src/tracing.js src/index.js
```

The `--require ./src/tracing.js` line is crucial. It initializes OpenTelemetry before Express starts, so every request is traced automatically.

### 3. Test Observability

```bash
# Send a test request
curl -X POST http://localhost:3000/api/agent/investigate \
  -H "Content-Type: application/json" \
  -d '{"task": "Why is the payment service slow?"}'

# Check dashboard
open http://localhost:3301/dashboard
```

### 4. Import the AI Agent Dashboard

```bash
curl -X POST http://localhost:3000/api/dashboard/auto-setup

# This returns:
# {
#   "success": true,
#   "dashboard": {
#     "uid": "sre-copilot-ai-agents",
#     "url": "http://localhost:3301/dashboard/sre-copilot-ai-agents"
#   }
# }
```

**This is what wins the Signals & Dashboards prize:** A dashboard that doesn't just show you what broke, but *helps you make decisions*.

---

## Advanced: Autonomous Remediation with Risk Scoring

The real power emerges when you combine observability with automation:

```javascript
const remediationPlan = {
  incidentType: 'high_latency',
  target: 'ecs_service', 
  riskScore: 15, // 0-100 (low = safe to auto-execute)
  actionCount: 1,
  mttrSavedMs: 300_000, // Estimated 5 minutes saved
};

// Risk scoring logic
const riskScore = 
  (toolReliability * 40) +          // 40%: how reliable is the tool?
  (automationMaturity * 30) +       // 30%: have we done this before?
  (rollbackCapability * 20) +       // 20%: can we undo this?
  (blastRadius * 10);               // 10%: how many customers affected?

// If risk is low enough, execute automatically
if (riskScore < 30) {
  executeRemediationAutomatically(plan);
  recordRemediationPlan({ ...plan, mttrSavedMs: calculateActualSavings() });
} else {
  notifyOncallEngineerForApproval(plan);
}
```

The observability thread continues:
1. **Decision span** tracks why we made this choice
2. **Action execution spans** track what actually happened
3. **Outcome metrics** track whether it worked
4. **Dashboard** shows the correlation between risk score and action success rate

---

## Why This Wins

1. **Completeness:** Most AI projects ship the model, not the observability. You're doing both.
2. **Actionability:** Your dashboard answers "What should I do?" not just "What broke?"
3. **Business Value:** MTTR saved metric proves ROI to stakeholders.
4. **Production-Ready:** Risk scoring + approval gates make this safe for critical systems.

---

## What's Next

Want to try this yourself?

1. **Clone the repo:** [GitHub link]
2. **Follow the setup guide** in the README
3. **Deploy locally with `docker compose up`**
4. **Send requests to trigger observability**
5. **Check the dashboard at `http://localhost:3301`**

---

## The Bottom Line

AI agents are amazing when they work and terrifying when they don't. The difference between "bleeding in production" and "controlled, debugged, business-impactful automation" is observability.

With OpenTelemetry + SigNoz, every decision your agent makes is visible. Every tool call is traced. Every cost is tracked. Every risk is scored.

That's how you build AI systems that you can actually trust.

---

**Tags:** `#AI #Observability #SigNoz #OpenTelemetry #DevOps #Automation #SRE`

**Sharing:** [Twitter] [LinkedIn] [Dev.to] [Hacker News]

