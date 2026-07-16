# Self-Hosting SigNoz in 10 Minutes: The Complete OpenTelemetry Setup
## From Zero to Production Observability (With AI Agents)

**Author:** Your Name | **Date:** July 15, 2026 | **Reading Time:** 10 mins | **Level:** Intermediate/Advanced

---

## TL;DR

Copy-paste this and you'll have a complete observability stack with:
- SigNoz backend (traces, metrics, logs, dashboards)
- ClickHouse database (scales to billions of events)
- OpenTelemetry collection
- Pre-built dashboard for AI agent monitoring
- Autonomous remediation playbooks

```bash
git clone [repo]
docker compose up -d
npm install && node --require ./src/tracing.js src/index.js
curl http://localhost:3000/api/dashboard/auto-setup
open http://localhost:3301
```

Done. Now we'll explain *why* this works and *how* to extend it.

---

## Why Self-Host SigNoz?

| Factor | SaaS (Datadog/New Relic) | Self-Hosted SigNoz |
|--------|--------------------------|-------------------|
| **Cost** | $$$$ (scales with data) | $0-100 (your infra) |
| **Data Privacy** | Sent to vendor | Stays local |
| **Customization** | Limited | Full control |
| **Setup Time** | 10 mins (vendor tie-in) | 10 mins (total freedom) |
| **Vendor Lock** | High | None |

For AI systems sending thousands of traces/minute, **self-hosted SigNoz saves tens of thousands of dollars annually** while giving you complete control.

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────┐
│  Your Application (Node.js + OpenTelemetry)             │
│  - Express server                                       │
│  - AI agent orchestrator                                │
│  - Tool executors (AWS, monitoring APIs, etc.)          │
└──────────────────┬──────────────────────────────────────┘
                   │
         ┌─────────▼──────────┐
         │ OTEL Collector     │
         │ (localhost:4317)   │
         └─────────┬──────────┘
                   │
      ┌────────────┼────────────┐
      │            │            │
┌─────▼──┐  ┌──────▼──┐  ┌─────▼──┐
│ Traces │  │ Metrics │  │  Logs  │
│(OTLP)  │  │ (OTLP)  │  │(OTLP)  │
└─────┬──┘  └──────┬──┘  └─────┬──┘
      └────────────┼────────────┘
                   │
         ┌─────────▼──────────────┐
         │  SigNoz Query Service  │
         │  (localhost:3301)      │
         └─────────┬──────────────┘
                   │
      ┌────────────┼────────────┐
      │            │            │
┌─────▼──────┐  ┌──▼────────┐  │
│  Web UI    │  │ ClickHouse│  │
│  Dashboards│  │ (Storage) │  │
└────────────┘  └───────────┘  │
                                │
                    ┌───────────┴──────┐
                    │  Your Machine    │
                    │  (Docker Network)│
                    └──────────────────┘
```

**Key point:** Everything runs on your machine. No data leaves your network. You can tear it down and redeploy in seconds.

---

## Step 1: Copy the Docker Compose File

The provided `docker-compose.yml` includes:

### ZooKeeper
- Distributed coordination for ClickHouse
- Enables high-availability setups later
- Single node for dev/testing

### ClickHouse Server
- Columnar database optimized for time-series
- Handles billions of events efficiently
- Stores all traces, metrics, logs

### SigNoz Backend Services
- Query service (API)
- Frontend (Web UI)
- OTEL Collector (receives spans, metrics, logs)

### Ports Exposed
```
3000  — Your application
3301  — SigNoz Web UI
4317  — OTEL gRPC receiver (from your app)
9411  — Zipkin receiver (optional)
8123  — ClickHouse HTTP
```

**Start everything:**
```bash
docker compose up -d
docker compose logs -f

# Wait ~30 seconds for ClickHouse to initialize
# Then ClickHouse health check should pass
```

---

## Step 2: Instrument Your Application

### Install Dependencies

```bash
npm install \
  @opentelemetry/api \
  @opentelemetry/sdk-node \
  @opentelemetry/auto-instrumentations-node \
  @opentelemetry/exporter-trace-otlp-http \
  @opentelemetry/exporter-metrics-otlp-http \
  @opentelemetry/sdk-trace-node \
  @opentelemetry/sdk-metrics \
  @opentelemetry/resources \
  @opentelemetry/semantic-conventions
```

### Create `src/tracing.js`

This file initializes OpenTelemetry **before** your application loads:

```javascript
const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { registerInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
const { Resource } = require('@opentelemetry/resources');
const { SemanticResourceAttributes } = require('@opentelemetry/semantic-conventions');

const resource = Resource.default().merge(
  new Resource({
    [SemanticResourceAttributes.SERVICE_NAME]: 'sre-copilot',
    [SemanticResourceAttributes.SERVICE_VERSION]: '1.0.0',
  }),
);

const tracerProvider = new NodeTracerProvider({ resource });
const otlpExporter = new OTLPTraceExporter({
  url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4317',
});

const batchSpanProcessor = require('@opentelemetry/sdk-trace-node').BatchSpanProcessor;
tracerProvider.addSpanProcessor(new batchSpanProcessor(otlpExporter));

tracerProvider.register();

// Auto-instrument popular libraries (Express, HTTP, AWS SDK, etc.)
registerInstrumentations({
  instrumentationConfig: {
    '@opentelemetry/instrumentation-fs': { enabled: false },
  },
});

console.log('✅ OpenTelemetry tracing initialized');
```

**Critical:** Start your app with:
```bash
node --require ./src/tracing.js src/index.js
```

The `--require` flag ensures tracing initializes **before** Express loads.

### Instrument Custom Spans

For your AI agent:

```javascript
const { trace } = require('@opentelemetry/api');
const tracer = trace.getTracer('sre-copilot-agent', '1.0.0');

async function investigateIncident(task) {
  const span = tracer.startSpan('agent.investigate', {
    attributes: {
      'incident.task': task.slice(0, 100),
      'user.id': customerId,
    },
  });

  try {
    // Your logic here
    const result = await callLLM(task);
    
    span.addEvent('agent.decision_made', {
      'decision.type': result.action,
      'confidence': result.confidence,
    });

    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (err) {
    span.recordException(err);
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw err;
  } finally {
    span.end();
  }
}
```

---

## Step 3: Send Test Data

### Via curl (quick test)

```bash
# Make a request to your app
curl -X POST http://localhost:3000/api/agent/investigate \
  -H "Content-Type: application/json" \
  -d '{"task": "Investigate payment service latency"}'
```

**Behind the scenes:**
1. Express auto-instrumentation traces the HTTP request
2. Your custom span tracer captures agent logic
3. OTEL Collector batches all events
4. ClickHouse stores them
5. SigNoz indexes them

### Via load test (realistic scenario)

```bash
npm run test:traffic

# This script sends 100 requests over 10 seconds
# Creates realistic latency, errors, and decision patterns
```

---

## Step 4: Import the AI Agent Dashboard

Your dashboard is pre-built with all the panels AI practitioners need:

```bash
# Automatic setup
curl -X POST http://localhost:3000/api/dashboard/auto-setup

# Returns:
{
  "success": true,
  "dashboard": {
    "uid": "sre-copilot-ai-agents",
    "url": "http://localhost:3301/dashboard/sre-copilot-ai-agents"
  }
}
```

**What's included in the dashboard:**

1. **LLM Latency Trend** (time series)
   - Detects OpenAI API slowness
   - Correlates with spike patterns
   - Alerts on > 5s median latency

2. **Error Rate % (gauge)**
   - Real-time percentage
   - Color-coded thresholds (green 0-5%, yellow 5-10%, red 10%+)
   - One number that tells you if you're bleeding

3. **Errors by Tool** (bar chart)
   - Shows which tool fails most often
   - Enables targeted debugging
   - Example: "restart_service fails 8%, others <1%"

4. **Token Cost Burn** (gauge)
   - USD spent per minute
   - Catches runaway prompts immediately
   - Helps CFO understand AI economics

5. **Tool Latency Distribution** (P50/P95/P99)
   - Reveals tail latencies
   - Example: "query_metrics P50 = 50ms, P99 = 2000ms"
   - Identifies performance outliers

6. **MTTR Saved Metric** (time series)
   - Cumulative minutes of downtime prevented
   - Answers: "Is this worth the cost?"
   - Demonstrates business impact to stakeholders

7. **Recent Errors Table** (with trace links)
   - Live ERROR-level logs
   - Click any traceId to view full trace cascade
   - Jump from symptom → root cause in seconds

8. **Remediation Actions** (bar chart)
   - Tracks what actions Autopilot executed
   - Lambda, ECS, EC2 breakdowns
   - Success vs. failure counts

Open http://localhost:3301 and navigate to the "sre-copilot-ai-agents" dashboard.

---

## Step 5: Trace Through a Real Scenario

Let's walk through what happens when something breaks:

### Scenario: LLM Latency Spike at 2:47 PM

**Action 1:** Dashboard gauge shows **10,000ms** latency (RED)

**Action 2:** Click the latency panel → drill into time series

You see:
- 2:40 PM - 800ms (normal)
- 2:45 PM - 800ms (normal)
- 2:47 PM - 10,000ms spike ⚠️
- 2:50 PM - returned to 800ms

**Action 3:** Click the spike → SigNoz opens trace details

Trace shows:
```
├─ HTTP POST /api/agent/investigate (200ms total) ✅
│  ├─ Middleware setup (5ms) ✅
│  ├─ Agent investigation (195ms total)
│  │  ├─ LLM call to OpenAI (9,800ms) 🔴 ← HERE'S THE CULPRIT
│  │  ├─ Tool 1: query_metrics (50ms) ✅
│  │  ├─ Tool 2: query_logs (30ms) ✅
│  │  └─ Decision: restart service (10ms) ✅
│  └─ Response serialization (1ms) ✅
```

**Conclusion:** OpenAI was slow, not your code. You can cross that off the debugging list.

### Scenario: Tool Failure Spike

Dashboard shows **Error Rate: 15%** (RED)

Click error panel → bar chart shows:
```
query_metrics:   0%
query_logs:      0%
restart_service: 42% ← PROBLEM
call_webhook:    0%
```

**Drill into restart_service spans:**
```
├─ Tool call: restart_service (x12 in last 5 min)
│  ├─ Attempt 1: 401 Unauthorized ❌
│  ├─ Attempt 2: 401 Unauthorized ❌
│  ├─ Attempt 3: 401 Unauthorized ❌
│  ├─ Attempt 4: 401 Unauthorized ❌
│  └─ ...
```

**Conclusion:** AWS credentials expired. Rotate them and the spike disappears.

This is **fast MTTR** enabled by observability.

---

## Extending: Add Your Own Dashboards

Once you understand the patterns, you can create dashboards for your business:

### Example: Cost Tracking Dashboard

```javascript
// In your code:
costCounter.add(estimatedCostUSD, {
  'model': 'gpt-4o',
  'agent': 'sre-copilot',
  'customer': customerId,
});
```

### In SigNoz UI:

1. **Create new dashboard**
2. **Add panel: Cost by Customer**
   ```
   Query: sum(llm_cost_total) by (customer)
   ```
3. **Add panel: Cost Trend**
   ```
   Query: rate(llm_cost_total[5m])
   ```

Now you track cost per customer, identify which AI features are expensive, and make data-driven decisions about pricing.

---

## Advanced: Connect to Alerting Systems

### Slack Alerts

Configure SigNoz to send alerts to Slack when:
- Error rate exceeds 10%
- LLM latency exceeds 5 seconds
- Daily cost exceeds budget

```javascript
// SigNoz UI → Alerts → New Alert
Rule: "agent_tool_error_rate_percent > 10"
Action: "POST to Slack #sre-incidents"
```

### PagerDuty Integration

For production:
```javascript
Rule: "llm_request_duration_ms > 8000 AND duration > 5m"
Action: "Trigger PagerDuty incident"
Severity: "High"
```

---

## Performance Tuning

### Default Setup (Dev/Testing)
- Stores last 7 days of data
- Suitable for < 10,000 spans/day
- ~10GB ClickHouse storage

### Production Setup
```bash
# Edit docker-compose.yml

# Increase ClickHouse memory
environment:
  CLICKHOUSE_DB_MAX_MEMORY_USAGE: 50G

# Enable compression
CLICKHOUSE_COMPRESSION_CODEC: lz4hc

# Add retention policy
RETENTION_DAYS: 90
```

---

## Cleanup & Next Steps

### Stop Everything

```bash
docker compose down -v  # Remove all data
```

### Save Configuration

```bash
# Export dashboard
curl http://localhost:3301/api/v1/dashboards/sre-copilot-ai-agents \
  > dashboard-export.json
```

### Deploy to Production

See our follow-up post: "Running SigNoz in Kubernetes with HA ClickHouse Cluster"

---

## Why This Matters for the Hackathon

✅ **Self-hosted** — no vendor tie-in, pure OSS  
✅ **Complete observability** — traces, metrics, logs, dashboards  
✅ **AI-specific** — built for agent debugging  
✅ **Business metrics** — MTTR saved, cost tracking  
✅ **Production-ready** — risk scoring, approval gates  

This is what "observable AI" looks like.

---

**Next Reading:**
- [Post 1: Why Your AI Agents Are Broken in Production](BLOG_POST_1)
- [Post 3: Running AI Agents at Scale with Kubernetes + SigNoz](BLOG_POST_3)

**Share this:** [Twitter] [LinkedIn] [Dev.to]

**Questions?** Comment below or reach out on [GitHub Discussions]
