'use strict';
/**
 * load-test.js — Traffic Generator for SigNoz Dashboard Population
 *
 * Sends 200 mixed requests to POST /api/agent/investigate over ~5 minutes.
 * Scenario mix:
 *   40% → normal requests (fast, succeed)
 *   25% → "complex" refund requests (triggers 8s latency spike)
 *   25% → payment requests (triggers 30% error rate)
 *   10% → long-input requests (triggers hallucination path)
 *
 * Run: node scripts/load-test.js
 * Or:  make test-traffic
 */

const http = require('http');

const BASE_URL   = process.env.API_URL || 'http://localhost:3000';
const TOTAL_REQS = parseInt(process.env.TOTAL_REQUESTS || '200', 10);
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '5', 10);
const DELAY_MS    = parseInt(process.env.DELAY_MS || '800', 10);

// ── Seed data ──────────────────────────────────────────────────────────────
const CUSTOMER_IDS = [
  'CUS-1001', 'CUS-1002', 'CUS-1003', 'CUS-2099',
  'CUS-5577', 'CUS-8821', 'CUS-3344', 'CUS-7766',
];

const SCENARIOS = [
  // 40% — Normal investigation
  {
    weight: 40,
    label:  'normal',
    body: () => ({
      task:       `Customer ${pick(CUSTOMER_IDS)} reported a payment issue. Please investigate.`,
      customerId: pick(CUSTOMER_IDS),
    }),
  },
  // 25% — Complex refund (triggers latency spike)
  {
    weight: 25,
    label:  'complex-refund',
    body: () => ({
      task:       `Process a complex refund for customer ${pick(CUSTOMER_IDS)}. Amount: $${randInt(200, 800)}. Reason: complex billing dispute from last quarter.`,
      customerId: pick(CUSTOMER_IDS),
    }),
  },
  // 25% — Payment (triggers 30% error rate)
  {
    weight: 25,
    label:  'payment',
    body: () => ({
      task:       `Charge customer ${pick(CUSTOMER_IDS)} for $${randInt(50, 500)}. Process the payment now.`,
      customerId: pick(CUSTOMER_IDS),
    }),
  },
  // 10% — Long input (triggers hallucination path)
  {
    weight: 10,
    label:  'long-input',
    body: () => ({
      task: `Customer ${pick(CUSTOMER_IDS)} has submitted an extremely detailed complaint about their account. ` +
        'They mention multiple failed transactions, incorrect billing cycles, missing refunds from previous months, '.repeat(6) +
        `and would like a full account audit. Customer ID: ${pick(CUSTOMER_IDS)}. Process this as a high-priority investigation.`,
      customerId: pick(CUSTOMER_IDS),
    }),
  },
];

// ── Utils ──────────────────────────────────────────────────────────────────
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

function weightedPick(scenarios) {
  const total = scenarios.reduce((s, sc) => s + sc.weight, 0);
  let r = Math.random() * total;
  for (const sc of scenarios) {
    r -= sc.weight;
    if (r <= 0) return sc;
  }
  return scenarios[scenarios.length - 1];
}

function post(url, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const opts = {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    };
    const urlObj = new URL(url);
    opts.hostname = urlObj.hostname;
    opts.port     = urlObj.port || 80;
    opts.path     = urlObj.pathname;

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => { req.destroy(); reject(new Error('Request timeout')); });
    req.write(payload);
    req.end();
  });
}

// ── Stats tracker ──────────────────────────────────────────────────────────
const stats = { sent: 0, success: 0, error: 0, timeout: 0 };
const byScenario = {};

async function sendRequest(idx) {
  const scenario = weightedPick(SCENARIOS);
  const body     = scenario.body();

  stats.sent++;
  byScenario[scenario.label] = (byScenario[scenario.label] || 0) + 1;

  const start = Date.now();
  try {
    const res = await post(`${BASE_URL}/api/agent/investigate`, body);
    const dur = Date.now() - start;
    if (res.status >= 200 && res.status < 300) {
      stats.success++;
      console.log(`  [${idx.toString().padStart(3)}] ✅ ${scenario.label.padEnd(14)} ${res.status} ${dur}ms`);
    } else {
      stats.error++;
      console.log(`  [${idx.toString().padStart(3)}] ❌ ${scenario.label.padEnd(14)} ${res.status} ${dur}ms`);
    }
  } catch (err) {
    stats.timeout++;
    console.log(`  [${idx.toString().padStart(3)}] ⏱  ${scenario.label.padEnd(14)} TIMEOUT/ERR: ${err.message}`);
  }
}

async function runLoadTest() {
  console.log('\n🔥 SRE Copilot Load Test');
  console.log(`   Target:      ${BASE_URL}`);
  console.log(`   Requests:    ${TOTAL_REQS}`);
  console.log(`   Concurrency: ${CONCURRENCY}`);
  console.log(`   Delay:       ${DELAY_MS}ms between batches`);
  console.log('─'.repeat(60));

  const batches = Math.ceil(TOTAL_REQS / CONCURRENCY);

  for (let b = 0; b < batches; b++) {
    const batchStart = b * CONCURRENCY + 1;
    const batchEnd   = Math.min(batchStart + CONCURRENCY - 1, TOTAL_REQS);

    const batch = [];
    for (let i = batchStart; i <= batchEnd; i++) {
      batch.push(sendRequest(i));
    }
    await Promise.all(batch);

    if (b < batches - 1) {
      await new Promise((r) => setTimeout(r, DELAY_MS));
    }
  }

  console.log('\n' + '─'.repeat(60));
  console.log('📊 Load Test Results:');
  console.log(`   Total sent:  ${stats.sent}`);
  console.log(`   ✅ Success:  ${stats.success} (${((stats.success / stats.sent) * 100).toFixed(1)}%)`);
  console.log(`   ❌ Errors:   ${stats.error}   (${((stats.error / stats.sent) * 100).toFixed(1)}%)`);
  console.log(`   ⏱  Timeouts: ${stats.timeout}`);
  console.log('\n   By scenario:');
  for (const [label, count] of Object.entries(byScenario)) {
    console.log(`     ${label.padEnd(16)}: ${count}`);
  }
  console.log('\n✅ Check your SigNoz dashboard at http://localhost:3301');
  console.log('   Services → sre-copilot → Traces\n');
}

runLoadTest().catch(console.error);
