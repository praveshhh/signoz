'use strict';
/**
 * Generates Autopilot remediation telemetry for the SigNoz dashboard.
 *
 * Run:
 *   npm run test:remediation
 */

const http = require('http');

const BASE_URL = process.env.API_URL || 'http://localhost:3005';
const TOTAL_RUNS = parseInt(process.env.TOTAL_REMEDIATION_RUNS || '18', 10);

const INCIDENTS = [
  'ec2-webapp-unhealthy',
  'aws-lambda-throttle',
  'ecs-memory-leak',
  'rds-connection-storm',
];

function post(path, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const urlObj = new URL(`${BASE_URL}${path}`);
    const req = http.request({
      method: 'POST',
      hostname: urlObj.hostname,
      port: urlObj.port || 80,
      path: urlObj.pathname,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });

    req.on('error', reject);
    req.setTimeout(15_000, () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });
    req.write(payload);
    req.end();
  });
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

async function main() {
  console.log('\nAutonomous Remediation Autopilot demo');
  console.log(`Target: ${BASE_URL}`);
  console.log(`Runs:   ${TOTAL_RUNS}`);
  console.log('-'.repeat(60));

  for (let i = 1; i <= TOTAL_RUNS; i++) {
    const incidentType = pick(INCIDENTS);
    const execute = i % 5 === 0;
    const body = {
      incidentType,
      approvalMode: execute ? 'auto' : 'manual',
      execute,
      maxRiskScore: 60,
    };

    const started = Date.now();
    const res = await post('/api/agent/remediation/autopilot', body);
    const durationMs = Date.now() - started;
    const parsed = JSON.parse(res.body);

    console.log(
      `[${String(i).padStart(2)}] ${res.status} ${incidentType.padEnd(22)} ` +
      `${parsed.mode.padEnd(18)} risk=${parsed.riskScore} mttrSaved=${parsed.mttrSavedMinutes}m ${durationMs}ms`
    );
  }

  console.log('\nOpen SigNoz and check the Autopilot Risk, Remediation Actions, and MTTR Saved panels.');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
