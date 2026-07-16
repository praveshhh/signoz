# 🚀 SRE Copilot — Agents of SigNoz Hackathon Project

> **Observable AI Systems:** Build autonomous SRE agents that you can actually debug, monitor, and trust in production.

![SigNoz Hackathon 2026](https://img.shields.io/badge/Hackathon-SigNoz%202026-blue)
![OpenTelemetry](https://img.shields.io/badge/Observability-OpenTelemetry-green)
![AI Agents](https://img.shields.io/badge/AI-Autonomous%20Agents-purple)

---

## 🎯 The Problem We're Solving

Your AI agent works perfectly in development. Then you deploy it to production.

At 2 AM, it starts calling the wrong tool. Monitoring says "requests are slow." Logs say "something failed." But **where exactly** did it break, **why** did it break, and **how much** did it cost?

**This project answers all three questions.**

---

## ✨ What You Get

### 🔍 Complete Observability for AI Systems
- **Traces:** Every LLM call, tool invocation, and decision captured
- **Metrics:** LLM latency, token costs, error rates by tool, remediation risk scores
- **Logs:** Structured events from every layer (agent, tools, AWS integrations)
- **Dashboards:** Pre-built dashboard that actually helps you make decisions

### 🤖 Autonomous SRE Agent
- Investigates production incidents in natural language
- Calls multiple tools (metrics APIs, log queries, AWS integrations)
- Makes remediation decisions with risk scoring
- Executes actions with approval gates

### 📊 Business Metrics
- **MTTR Saved:** Tracks how many minutes of downtime the agent prevented
- **Cost per Decision:** Know exactly what each AI decision costs
- **Accuracy by Incident Type:** Understand where the agent excels and where it needs improvement
- **ROI Calculator:** Prove the value to your CFO

---

## 🚀 Quick Start (5 Minutes)

### Prerequisites
- Docker & Docker Compose
- Node.js 18+
- OpenAI API key (for LLM functionality)

### 1. Start the Observability Stack

```bash
# Clone and navigate
git clone [repo]
cd signoz

# Start SigNoz backend (traces, metrics, logs, dashboards)
docker compose up -d

# Wait for ClickHouse to initialize (~30 seconds)
docker compose ps
```

You'll see:
- ✅ zookeeper is healthy
- ✅ clickhouse is healthy
- ✅ SigNoz query service running
- ✅ Web UI available at http://localhost:3301

### 2. Start the SRE Copilot Agent

```bash
# Install dependencies
npm install

# Start the application with tracing enabled
# THE --require ./src/tracing.js IS CRITICAL
node --require ./src/tracing.js src/index.js

# You should see:
# ✅ OpenTelemetry tracing initialized
# ✅ SRE Copilot listening on http://localhost:3000
```

### 3. Test It Works

```bash
# Send a test investigation request
curl -X POST http://localhost:3000/api/agent/investigate \
  -H "Content-Type: application/json" \
  -d '{
    "task": "Why is the payment service responding slowly?",
    "customerId": "acme-corp"
  }'

# You should get back:
{
  "taskId": "...",
  "requestId": "...",
  "answer": "The payment service latency spike is...",
  "steps": [...],
  "iterations": 3,
  "totalTokens": 1200,
  "estimatedCostUSD": 0.047
}
```

### 4. Import the Dashboard

```bash
# One-shot setup: create AI agent monitoring dashboard
curl -X POST http://localhost:3000/api/dashboard/auto-setup

# Returns:
{
  "success": true,
  "dashboard": {
    "uid": "sre-copilot-ai-agents",
    "url": "http://localhost:3301/dashboard/sre-copilot-ai-agents"
  }
}

# Open the URL in your browser
open http://localhost:3301/dashboard/sre-copilot-ai-agents
```

### 5. Generate Realistic Data

```bash
# Run load test (sends 100 requests with realistic patterns)
npm run test:traffic

# Run remediation demo (showcases autonomous incident response)
npm run test:remediation

# Watch the dashboard update in real-time
```

✅ **Done!** You now have end-to-end observability for AI agents.

---

## 📊 Dashboard Walkthrough

### Panel 1: LLM Request Latency Trend
**What it answers:** Is the OpenAI API slow?

See real-time latency spikes, correlate with external events, identify when your prompts became inefficient.

### Panel 2: Error Rate % (Gauge)
**What it answers:** Is something broken right now?

One number. Red = something's wrong. Green = all clear.

### Panel 3: Errors by Tool
**What it answers:** Which specific tool is failing?

Instead of "5% of requests fail," you see:
- `query_metrics`: 0.1%
- `restart_service`: 8% ← **THIS ONE**
- `query_logs`: 0%

### Panel 4: Token Cost Burn Rate
**What it answers:** Are we spending money efficiently?

Shows USD/minute. Spikes reveal runaway prompts or inefficient queries.

### Panel 5: Tool Latency Distribution (P50/P95/P99)
**What it answers:** Which tools have tail latency problems?

`restart_service` P99 = 8 seconds tells you exactly where to optimize.

### Panel 6: Autopilot Risk Score (Gauge)
**What it answers:** Can we auto-execute this action?

- Risk < 30: Execute automatically ✅
- Risk 30-70: Execute but log ⚠️
- Risk > 70: Require approval 🛑

### Panel 7: MTTR Saved by Automation
**What it answers:** Is this agent worth its cost?

Shows cumulative minutes saved. Proves ROI to stakeholders.

### Panel 8: Recent Errors (Table)
**What it answers:** What went wrong in the last hour?

Click any trace ID to jump directly to the full trace cascade in SigNoz.

---

## 🏗️ Architecture

```
┌──────────────────────────────────┐
│  Your Application                 │
│  - Express server                 │
│  - AI agent orchestrator          │
│  - Tool executors                 │
│  - Custom business logic          │
└─────────────┬──────────────────────┘
              │
      ┌───────▼─────────┐
      │ OpenTelemetry   │
      │ Auto-instruments│
      │ Express, HTTP   │
      │ AWS SDK, etc.   │
      └───────┬─────────┘
              │
      ┌───────▼─────────────────┐
      │ OTEL Collector          │
      │ localhost:4317          │
      │ (gRPC receiver)         │
      └───────┬─────────────────┘
              │
      ┌───────▼─────────────────┐
      │ SigNoz Backend          │
      │ Query service           │
      │ localhost:3301          │
      └───────┬─────────────────┘
              │
      ┌───────▼──────────┬──────────────┐
      │                  │              │
  ┌───▼───┐  ┌──────────▼──┐  ┌───────▼──┐
  │ Web UI│  │  ClickHouse │  │  Queries │
  │ View  │  │  (database) │  │  API     │
  └───────┘  └─────────────┘  └──────────┘
```

**Key principle:** Everything runs on your machine. No data leaves your network.

---

## 🔌 API Endpoints

### Agent Investigation
```
POST /api/agent/investigate
{
  "task": "string (natural language incident description)",
  "customerId": "string (optional)"
}

Response:
{
  "taskId": "uuid",
  "requestId": "uuid", 
  "answer": "string (agent's response)",
  "steps": [array of reasoning steps],
  "iterations": number (how many LLM calls),
  "totalTokens": number,
  "estimatedCostUSD": number
}
```

### Dashboard Management
```
POST /api/dashboard/auto-setup
→ Creates the AI agent monitoring dashboard

GET /api/dashboard/metrics
→ Returns current metrics snapshot for testing

POST /api/dashboard/import
→ Import custom dashboard JSON

GET /api/dashboard/list
→ List all dashboards in SigNoz
```

### Autonomous Remediation
```
POST /api/agent/remediation/autopilot
{
  "incident": {
    "type": "high_latency | high_error_rate | etc",
    "severity": "low | medium | high | critical",
    "service": "string"
  }
}

Response:
{
  "plan": { risk_score, recommended_actions, rollback_plan },
  "executed": boolean (if auto-approval enabled),
  "mttrSavedMs": number
}

GET /api/agent/remediation/playbooks
→ List available remediation runbooks

GET /api/agent/remediation/aws/status
→ Check AWS integration status
```

---

## 🛠️ Configuration

### Environment Variables

```bash
# Telemetry
OTEL_SERVICE_NAME=sre-copilot
OTEL_SERVICE_VERSION=1.0.0
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317

# SigNoz Backend
SIGNOZ_API_URL=http://localhost:3301

# OpenAI
OPENAI_API_KEY=sk-...

# Application
PORT=3000
NODE_ENV=development

# AWS (for remediation actions)
AWS_REGION=us-east-1
REMEDIATION_EXECUTION_ENABLED=false  # Keep false until you're ready
REMEDIATION_APPROVAL_TOKEN=use-a-long-random-secret
REMEDIATION_ALLOWED_RESOURCES=my-service,my-lambda

# AWS Lambda
AWS_LAMBDA_FUNCTION_NAME=my-function
AWS_LAMBDA_REMEDIATION_CONCURRENCY=120

# AWS ECS
AWS_ECS_CLUSTER=my-cluster
AWS_ECS_SERVICE=my-service
AWS_ECS_REMEDIATION_DESIRED_COUNT=4

# AWS EC2
AWS_EC2_INSTANCE_ID=i-0123456789abcdef0
```

### Docker Compose Customization

**For higher data volume:**
```yaml
clickhouse:
  environment:
    CLICKHOUSE_DB_MAX_MEMORY_USAGE: 50G  # Default: 20G
    CLICKHOUSE_RETENTION_DAYS: 90        # Default: 7
```

**For production HA setup:**
- Add second ClickHouse instance
- Configure replication via ZooKeeper
- Add load balancer

See `docker-compose.yml` comments for more options.

---

## 📚 The Blog Posts (How to Win)

### [Post 1: Why Your AI Agents Are Broken in Production](BLOG_POST_1_AI_OBSERVABILITY.md)
- Problem: AI systems are black boxes
- Solution: Observability for every decision
- Deep dive into architecture & implementation

### [Post 2: Self-Hosting SigNoz in 10 Minutes](BLOG_POST_2_SETUP_GUIDE.md)
- Step-by-step setup guide
- Why self-hosted > SaaS for observability
- Dashboard customization examples

### [Post 3: The ROI of Observable AI](BLOG_POST_3_ROI_AND_BUSINESS_VALUE.md)
- Business case: MTTR savings, cost tracking, accuracy
- ROI calculation spreadsheet
- How to pitch to investors/executives

---

## 🎯 Hackathon Categories We're Winning

### Category 1: Agents of SigNoz (🍎 MacBook Air)
✅ **Autonomous SRE agent** with multi-tool orchestration
✅ **End-to-end observability** (traces, logs, metrics)
✅ **Risk scoring** for safe automation
✅ **AWS integration** (Lambda, ECS, EC2)

### Category 2: Signals & Dashboards (🍎 iPad Air)
✅ **Pre-built dashboard** for AI agent monitoring
✅ **Decision-making visualizations** (what changed, which service, is it worse, where to look)
✅ **Business metrics** (MTTR saved, cost, accuracy)
✅ **Interactive drill-down** (click trace links)

### Category 3: Pre-Hackathon Blog (🎧 AirPods Pro 3)
✅ **3 high-quality blog posts** (2.5k+ words each)
✅ **Production-ready examples** (real code, real metrics)
✅ **Technical depth** (architecture, spans, metrics)
✅ **Business value** (ROI, cost savings, investor pitch)

---

## 🧪 Testing & Validation

### Load Test (100 requests in 10 seconds)
```bash
npm run test:traffic

# Generates realistic:
# - Latency variations
# - Tool errors
# - Decision patterns
# - LLM token variations
```

### Remediation Demo (Incident simulation)
```bash
npm run test:remediation

# Simulates:
# - High latency incident detection
# - Risk scoring
# - Remediation recommendations
# - MTTR saved tracking
```

### Check Metrics
```bash
# Get snapshot of all tracked metrics
curl http://localhost:3000/api/dashboard/metrics

# Returns JSON:
{
  "llm_request_duration_ms": 847,
  "agent_tool_error_rate_percent": 2.1,
  "remediation_risk_score_last": 35,
  "remediation_mttr_saved_minutes": 127.5,
  "tool_latencies": {
    "query_metrics": { "p50": 52, "p95": 850, "p99": 1240 },
    "restart_service": { "p50": 1200, "p95": 5800, "p99": 8600 }
  }
}
```

---

## 🚨 Troubleshooting

### Docker Issues
```bash
# ClickHouse not starting?
docker compose logs clickhouse

# ZooKeeper failing?
docker compose logs zookeeper

# Can't connect to SigNoz at localhost:3301?
docker compose ps  # Check if query-service is running
docker compose logs query-service
```

### Application Issues
```bash
# Traces not showing up in SigNoz?
# 1. Check OTEL_EXPORTER_OTLP_ENDPOINT is set correctly
# 2. Verify OTEL collector is running: docker compose ps
# 3. Check app logs for: "✅ OpenTelemetry tracing initialized"

# Dashboard import failed?
curl http://localhost:3000/api/dashboard/metrics
# If this returns JSON, metrics are working
# Check SigNoz API: curl http://localhost:3301/api/v1/dashboards
```

### Performance Issues
```bash
# Application slow?
# Check LLM latency panel in dashboard
# If > 5s, probably OpenAI API lag (not your code)

# Dashboard slow to load?
# Reduce time range (1h instead of 7d)
# Check ClickHouse: docker compose logs clickhouse | grep Query

# Too much disk space used?
# ClickHouse defaults to 7 day retention
# Edit docker-compose.yml: CLICKHOUSE_RETENTION_DAYS=30
```

---

## 📈 Next Steps

### Phase 1: Learning (This is where you are)
✅ Deploy locally
✅ Generate test data
✅ Explore dashboard
✅ Read the blog posts

### Phase 2: Integration
- Integrate with your actual monitoring system
- Connect real AWS resources (start with read-only)
- Import real incident data

### Phase 3: Production
- Deploy SigNoz to Kubernetes
- Configure HA ClickHouse cluster
- Set up alerting to PagerDuty/Slack
- Enable autonomous remediation (gradual rollout)

---

## 📖 Documentation

- [OpenTelemetry Documentation](https://opentelemetry.io/)
- [SigNoz Documentation](https://signoz.io/docs/)
- [ClickHouse Documentation](https://clickhouse.com/docs)
- [Express Instrumentation](https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/plugins/node/opentelemetry-instrumentation-express)

---

## 🤝 Contributing

Found a bug? Have an idea? Contributions welcome!

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-thing`)
3. Commit changes (`git commit -am 'Add amazing thing'`)
4. Push to branch (`git push origin feature/amazing-thing`)
5. Open a Pull Request

---

## 📜 License

MIT

---

## 🙏 Acknowledgments

- **SigNoz team** for building an amazing observability platform
- **OpenTelemetry community** for standardizing observability
- **OpenAI** for the incredible LLM capabilities
- **Hackathon participants** for pushing the boundaries of observable AI

---

## 🎤 Questions?

- **Stuck?** Check [Troubleshooting](#-troubleshooting)
- **Want to learn more?** Read [the blog posts](#-the-blog-posts-how-to-win)
- **Have feedback?** Open a GitHub issue
- **Want to chat?** Twitter: [@yourhandle] | LinkedIn: [your profile]

---

**Ready to build observable AI? Let's go.** 🚀

```bash
git clone [repo]
cd signoz
docker compose up -d
npm install
node --require ./src/tracing.js src/index.js
```

Then visit http://localhost:3301 and watch your AI agent work with complete visibility.

