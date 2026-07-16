---

## Autonomous Remediation Autopilot

This project now includes a SigNoz-native automation layer for AWS/DevOps
incidents. The Autopilot converts production symptoms into guarded remediation
runbooks with risk scoring, rollback commands, blast-radius controls, and
OpenTelemetry spans for every decision.

### Production AWS setup

Install the AWS SDK clients before enabling real remediation:

```bash
npm install @aws-sdk/client-lambda @aws-sdk/client-ecs @aws-sdk/client-ec2 --save
```

Configure `.env` for your hosted app:

```bash
AWS_REGION=ap-south-1
REMEDIATION_EXECUTION_ENABLED=false
REMEDIATION_APPROVAL_TOKEN=use-a-long-random-secret
REMEDIATION_ALLOWED_RESOURCES=my-lambda-function,my-ecs-service,i-0123456789abcdef0

AWS_LAMBDA_FUNCTION_NAME=my-lambda-function
AWS_LAMBDA_REMEDIATION_CONCURRENCY=120

AWS_ECS_CLUSTER=my-prod-cluster
AWS_ECS_SERVICE=my-ecs-service
AWS_ECS_REMEDIATION_DESIRED_COUNT=4

AWS_EC2_INSTANCE_ID=i-0123456789abcdef0
```

Use an IAM role or access key with least privilege. Start with read-only plus
only the mutation actions you want the Copilot to perform:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "lambda:GetFunctionConcurrency",
        "lambda:PutFunctionConcurrency",
        "ecs:DescribeServices",
        "ecs:UpdateService",
        "ec2:DescribeInstanceStatus",
        "ec2:RebootInstances"
      ],
      "Resource": "*"
    }
  ]
}
```

Keep `REMEDIATION_EXECUTION_ENABLED=false` while validating dry-runs. Only set
it to `true` after your resource allowlist and IAM permissions are correct.

Check integration status:

```bash
curl http://localhost:3005/api/agent/remediation/aws/status
```

Wire SigNoz or another alert source to the generic webhook:

```bash
curl -X POST http://localhost:3005/api/agent/remediation/alert \
  -H "Content-Type: application/json" \
  -d '{
    "alertname": "Lambda throttles above SLO",
    "service": "checkout",
    "severity": "critical",
    "description": "checkout-authorizer Lambda throttle count is above threshold"
  }'
```

The webhook defaults to dry-run. To let an approved alert execute a real AWS
action, include `execute=true`, `approvalMode=auto`, and the approval token.

Run a dry-run against the production-configured target:

```bash
curl -X POST http://localhost:3005/api/agent/remediation/autopilot \
  -H "Content-Type: application/json" \
  -d '{
    "incidentType": "aws-lambda-throttle",
    "approvalMode": "manual",
    "execute": false,
    "maxRiskScore": 60
  }'
```

For your EC2-hosted web application, use:

```bash
curl -X POST http://localhost:3005/api/agent/remediation/autopilot \
  -H "Content-Type: application/json" \
  -d '{
    "incidentType": "ec2-webapp-unhealthy",
    "approvalMode": "manual",
    "execute": false,
    "maxRiskScore": 60
  }'
```

After validation, the same incident type can reboot only the allowlisted EC2
instance:

```bash
curl -X POST http://localhost:3005/api/agent/remediation/autopilot \
  -H "Content-Type: application/json" \
  -d '{
    "incidentType": "ec2-webapp-unhealthy",
    "approvalMode": "auto",
    "execute": true,
    "maxRiskScore": 60,
    "approvalToken": "use-a-long-random-secret"
  }'
```

Execute a real AWS action only after approval:

```bash
curl -X POST http://localhost:3005/api/agent/remediation/autopilot \
  -H "Content-Type: application/json" \
  -d '{
    "incidentType": "aws-lambda-throttle",
    "approvalMode": "auto",
    "execute": true,
    "maxRiskScore": 60,
    "approvalToken": "use-a-long-random-secret"
  }'
```

Production safety rules enforced by code:

- Real execution is disabled unless `REMEDIATION_EXECUTION_ENABLED=true`.
- The request must include the configured approval token.
- The target resource must be in `REMEDIATION_ALLOWED_RESOURCES`.
- The playbook risk score must be below `maxRiskScore`.
- Only typed AWS operations are supported; arbitrary shell commands are never executed.

### API

```bash
curl -X POST http://localhost:3005/api/agent/remediation/autopilot \
  -H "Content-Type: application/json" \
  -d '{
    "incidentType": "aws-lambda-throttle",
    "approvalMode": "manual",
    "execute": false,
    "maxRiskScore": 60
  }'
```

Supported incident types:

- `ec2-webapp-unhealthy`
- `aws-lambda-throttle`
- `ecs-memory-leak`
- `rds-connection-storm`

Generate remediation telemetry for the dashboard:

```bash
npm run test:remediation
```

Hackathon pitch: SigNoz does not only show that production is broken. It turns
telemetry into a safe automation plan with rollback commands, risk gates, and a
trace-linked audit trail.

<div align="center">

# 🕵️ SRE Copilot — Agents of SigNoz

**An AI-powered SRE assistant that investigates production incidents using tool-calling,  
fully observable via SigNoz OpenTelemetry-native observability.**

[![WeMakeDevs Hackathon](https://img.shields.io/badge/WeMakeDevs-Agents%20of%20SigNoz-e5502a?style=for-the-badge)](https://wemakedevs.org/hackathons/signoz)
[![SigNoz](https://img.shields.io/badge/SigNoz-OpenTelemetry%20Native-orange?style=for-the-badge)](https://signoz.io)
[![OpenTelemetry](https://img.shields.io/badge/OpenTelemetry-Instrumented-blue?style=for-the-badge)](https://opentelemetry.io)
[![Node.js](https://img.shields.io/badge/Node.js-20%20LTS-green?style=for-the-badge)](https://nodejs.org)

</div>

---

## 🎯 The Problem

AI agents in production are black boxes. When your `processPayment()` service starts failing at 2am:

- **Which tool call failed?** You don't know.
- **Was it a latency spike or an error?** You're guessing.
- **How many tokens did that hallucinated call waste?** No idea.
- **Where's the log that shows the stack trace?** Good luck finding it.

**If you can't observe your AI agents, you don't own them.**

---

## 💡 The Solution: SRE Copilot

SRE Copilot is a production-grade AI agent that:

1. Accepts natural language investigation requests (`"Why is the payment service failing?"`)
2. Uses **LLM tool-calling** to gather data from simulated microservices
3. Provides root-cause analysis with a clear explanation
4. Is **100% observable** — every LLM call, every tool invocation, every error is a queryable span in SigNoz

The meta-magic: **the agent can query SigNoz to diagnose itself.**

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        SRE Copilot Stack                            │
│                                                                     │
│  User Request                                                       │
│      │                                                              │
│      ▼                                                              │
│  Express.js API (POST /api/agent/investigate)                       │
│      │                                                              │
│      ▼                                                              │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │            Agent Orchestrator (LLM Tool-Calling Loop)        │   │
│  │                                                             │   │
│  │  Iteration 1: LLM → fetchCustomerData()  → result          │   │
│  │  Iteration 2: LLM → calculateRefund()    → result          │   │
│  │  Iteration 3: LLM → processPayment()     → ERROR ⚠️        │   │
│  │  Iteration 4: LLM → querySignozTraces()  → diagnosis       │   │
│  └─────────────────────────────────────────────────────────────┘   │
│      │                                                              │
│      ▼                                                              │
│  OpenTelemetry SDK (auto + manual instrumentation)                  │
│      │                                                              │
│      ▼                                                              │
│  OTel Collector → ClickHouse → SigNoz UI (localhost:3301)          │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Quick Start

### Prerequisites
- Docker & Docker Compose
- `make` (GNU Make)
- An OpenAI API key

### 1. Clone and configure

```bash
git clone https://github.com/your-username/sre-copilot-signoz
cd sre-copilot-signoz
cp .env.example .env
# Edit .env and set your OPENAI_API_KEY
```

### 2. Boot the full stack

```bash
make up
```

This starts:
- **SigNoz** (ClickHouse + Query Service + Frontend + OTel Collector)
- **SRE Copilot** Express backend

Wait ~60 seconds for SigNoz to fully initialize.

### 3. Verify everything is running

```bash
make health
# → { "status": "ok", "service": "sre-copilot", ... }
```

Open **SigNoz UI → http://localhost:3301**

### 4. Generate test traffic

```bash
make test-traffic
# Sends 200 mixed requests with realistic failure scenarios
```

### 5. Watch the magic in SigNoz

Open http://localhost:3301 → **Services** → `sre-copilot` → **Traces**

---

## 🔧 API Reference

### `POST /api/agent/investigate`

Run the SRE Copilot on a natural language task.

```bash
curl -X POST http://localhost:3005/api/agent/investigate \
  -H "Content-Type: application/json" \
  -d '{
    "task": "Customer CUS-1234 has a payment failure. Investigate and process a refund if appropriate.",
    "customerId": "CUS-1234"
  }'
```

**Response:**
```json
{
  "taskId": "abc-123",
  "answer": "I investigated customer CUS-1234... [root cause analysis]",
  "steps": [
    { "type": "tool_call", "tool": "fetchCustomerData", "result": {...} },
    { "type": "tool_call", "tool": "processPayment", "error": "503 Service Unavailable" },
    { "type": "final_answer", "content": "..." }
  ],
  "metadata": {
    "iterations": 3,
    "totalTokens": 1247,
    "estimatedCostUSD": 0.000187,
    "durationMs": 4521
  }
}
```

### `POST /api/agent/demo`

Runs a random pre-built demonstration scenario.

### `GET /api/agent/tools`

Lists all available tools with descriptions.

---

## 🐛 The Intentional Bugs (Observability Lab)

The agent contains **four engineered failure scenarios** — the goal is to demonstrate how SigNoz makes each one immediately visible and debuggable.

| # | Tool | Trigger | Behavior | SigNoz Signal |
|---|------|---------|----------|---------------|
| 1 | `calculateRefund` | `"complex"` in task | **8-second latency spike** | Span duration > 8000ms; P99 heatmap spikes red |
| 2 | `processPayment` | Random 30% | **503 Service Unavailable** | Error span + correlated log with stack trace |
| 3 | `processPayment` | Random 5% | **429 Rate Limited** | Error span with `http.status_code=429` attribute |
| 4 | Agent LLM | Input > 500 chars | **JSON parse failure (hallucination)** | Span with `agent.hallucination.detected=true` attribute |

---

## 📊 Dashboard Walkthrough: Investigating a Live Bug

> **Scenario:** Users are reporting payment failures. You get paged at 2am.  
> **Time to resolution using SigNoz: < 2 minutes.**

### Step 1: Open the SRE Copilot Dashboard

1. Go to http://localhost:3301
2. Click **Dashboards** → Import `dashboards/sre-copilot-dashboard.json`
3. The dashboard loads with 6 panels

### Step 2: "What Changed?" — LLM Latency Panel

Look at the **LLM Request Latency** time-series chart.

You'll see two patterns:
- Baseline: ~500ms (normal GPT-4o calls)
- Periodic spikes to 8000ms+ (the "complex" refund bug)

> 💡 The spikes correlate perfectly with requests containing "complex" in the task input.

### Step 3: "Which Service is Affected?" — Errors by Tool Bar Chart

The **Errors by Tool** bar chart shows:
```
processPayment   ████████████████  ~30 errors
calculateRefund  ██               ~2 errors
fetchCustomerData                  0 errors
```

`processPayment` is clearly the broken tool. **30 seconds to identify the failing component.**

### Step 4: "Is It Getting Worse?" — Error Rate Gauge

The **Live Error Rate** gauge shows: **~32%**

This matches the 30% engineered error rate exactly. If this number is climbing, the incident is escalating.

### Step 5: "Where Do I Investigate Next?" — Error Log Table

Click any row in the **ERROR Logs** table. You'll see:

```json
{
  "timestamp": "2026-07-14T09:15:42.301Z",
  "severity": "ERROR",
  "message": "Tool execution failed",
  "tool": "tool.processPayment",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "spanId": "00f067aa0ba902b7",
  "error": "Payment gateway unavailable",
  "errorCode": "503"
}
```

### Step 6: Click the TraceId → Root Cause Found

Clicking `traceId` opens the full distributed trace:

```
POST /api/agent/investigate               4521ms
  └── agent.run                           4500ms
        ├── agent.llm.call (iter 1)        612ms ✅
        │     └── tool.fetchCustomerData   147ms ✅
        ├── agent.llm.call (iter 2)        589ms ✅
        │     └── tool.calculateRefund     203ms ✅
        └── agent.llm.call (iter 3)        891ms ✅
              └── tool.processPayment      342ms ❌ ERROR
                    http.status_code = 503
                    payment.provider = stripe-mock
                    engineered.bug = 503-random
```

**Root cause identified in under 2 minutes, without touching a single log file.**

---

## 📡 OpenTelemetry Instrumentation Details

### Auto-Instrumentation
- All HTTP requests (Express routes, external API calls)
- DNS lookups, TCP connections
- Node.js runtime metrics

### Custom Spans
Every tool call creates a child span with:
```javascript
span.setAttributes({
  'tool.name':           'processPayment',
  'tool.success':        false,
  'tool.error.code':     '503',
  'tool.duration.ms':    342,
  'customer.id':         'CUS-1234',
  'payment.amount':      250,
  'engineered.bug':      '503-random',
});
```

### LLM Span Attributes
Every OpenAI API call captures:
```javascript
span.setAttributes({
  'ai.model.name':             'gpt-4o',
  'ai.prompt.tokens':          847,
  'ai.completion.tokens':      212,
  'ai.estimated.cost.usd':     0.000187,
  'ai.response.finish.reason': 'tool_calls',
  'ai.response.latency.ms':    612,
  'agent.iteration':           2,
});
```

### Custom Metrics (Track 02: Signals & Dashboards)
| Metric | Type | Description |
|--------|------|-------------|
| `llm.request.duration` | Histogram | LLM API latency distribution |
| `llm.token.usage` | Counter | Tokens by type (prompt/completion) |
| `llm.cost.total` | Counter | Estimated USD spend |
| `agent.tool.calls` | Counter | Tool invocations by name |
| `agent.tool.errors` | Counter | Errors by tool + error code |
| `agent.tool.duration` | Histogram | Per-tool latency |
| `http.active.requests` | UpDownCounter | In-flight requests |

### Log Correlation
Every Winston log line includes:
```json
{
  "level": "error",
  "message": "Tool execution failed",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "spanId":  "00f067aa0ba902b7",
  "service": "sre-copilot"
}
```

Click any `traceId` in SigNoz Logs → instantly jumps to the trace.

---

## 🛠️ Make Commands

```bash
make up           # Start the full stack
make down         # Stop everything
make logs         # Tail all logs
make logs-app     # Tail backend logs only
make test-traffic # Generate 200 mixed test requests
make health       # Check API health
make restart      # Restart only the backend
make clean        # Remove all containers and volumes
```

---

## 📁 Project Structure

```
sre-copilot-signoz/
├── Makefile                              # All dev commands
├── Dockerfile                            # Multi-stage Express build
├── docker-compose.yml                    # SigNoz + Backend orchestration
├── signoz-config/
│   ├── otel-collector-config.yaml        # OTel Collector pipeline
│   ├── prometheus.yml                    # Metrics scrape config
│   └── nginx-config.conf                 # SigNoz frontend proxy
├── src/
│   ├── tracing.js                        # OTel SDK bootstrap (--require)
│   ├── logger.js                         # Winston + trace correlation
│   ├── metrics.js                        # Custom OTel metrics
│   ├── index.js                          # Express app entry
│   ├── routes/
│   │   ├── health.js                     # GET /health
│   │   └── agent.js                      # POST /api/agent/investigate
│   ├── agent/
│   │   ├── orchestrator.js               # LLM tool-calling loop
│   │   └── tools.js                      # Instrumented tools + bugs
│   └── middleware/
│       └── telemetry.js                  # Request span enrichment
├── scripts/
│   └── load-test.js                      # Traffic generator
└── dashboards/
    └── sre-copilot-dashboard.json        # Importable SigNoz dashboard
```

---

## 🏆 Hackathon Track Coverage

| Track | What This Project Does |
|-------|----------------------|
| **Track 01: AI & Agent Observability** | Full LLM agent with nested OTel spans, token tracking, hallucination detection |
| **Track 02: Signals & Dashboards** | 6-panel custom dashboard, 7 custom metrics, log-to-trace correlation |
| **Track 03: Build Your Own** | Novel SRE Copilot concept — the agent observes itself via `querySignozTraces()` |

---

## 🙏 Built With

- [SigNoz](https://signoz.io) — OpenTelemetry-native observability platform
- [OpenTelemetry](https://opentelemetry.io) — Instrumentation standard
- [OpenAI](https://openai.com) — LLM with tool-calling
- [Express.js](https://expressjs.com) — HTTP server
- [Winston](https://github.com/winstonjs/winston) — Structured logging
- [ClickHouse](https://clickhouse.com) — Telemetry storage

---

<div align="center">
Made with ❤️ for the <strong>Agents of SigNoz</strong> hackathon by WeMakeDevs
</div>
