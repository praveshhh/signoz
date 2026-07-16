'use strict';
/**
 * remediation.js - Autonomous Remediation Autopilot
 *
 * Turns production symptoms into guarded AWS/DevOps runbooks and emits
 * observable decision traces. This module is demo-safe: actions are simulated,
 * but the contract mirrors what a real AWS SSM, ECS, Lambda, RDS, or Kubernetes
 * integration would execute after approval.
 */

const { trace, SpanStatusCode } = require('@opentelemetry/api');
const logger = require('../logger');
const { recordRemediationPlan } = require('../metrics');
const { executeAwsAction, getAwsIntegrationStatus } = require('./awsRemediation');

const tracer = trace.getTracer('sre-copilot-remediation', '1.0.0');

const INCIDENT_PLAYBOOKS = {
  'ec2-webapp-unhealthy': {
    title: 'EC2 Web App Health Recovery',
    target: 'aws.ec2.webapp',
    environment: 'production',
    symptom: 'The hosted web application is unhealthy, unreachable, or returning elevated 5xx errors.',
    rootCause: 'The EC2 instance or application process may be stuck, overloaded, or failing instance status checks.',
    riskScore: 42,
    mttrSavedMs: 18 * 60 * 1000,
    signals: [
      { name: 'http.server.error_rate', value: 8.4, threshold: 2, unit: '%' },
      { name: 'http.server.duration.p95', value: 3200, threshold: 1000, unit: 'ms' },
      { name: 'aws.ec2.instance_status_check_failed', value: 1, threshold: 0, unit: 'bool' },
    ],
    actions: [
      {
        id: 'inspect-ec2-instance-health',
        provider: 'aws',
        resource: process.env.AWS_EC2_INSTANCE_ID || 'i-your-instance-id',
        command: 'aws ec2 describe-instance-status --instance-ids $AWS_EC2_INSTANCE_ID --include-all-instances',
        aws: {
          operation: 'ec2.describeInstanceStatus',
          instanceId: process.env.AWS_EC2_INSTANCE_ID || 'i-your-instance-id',
        },
        type: 'diagnose',
        risk: 'low',
        rollback: 'no rollback required for read-only health inspection',
      },
      {
        id: 'reboot-ec2-instance',
        provider: 'aws',
        resource: process.env.AWS_EC2_INSTANCE_ID || 'i-your-instance-id',
        command: 'aws ec2 reboot-instances --instance-ids $AWS_EC2_INSTANCE_ID',
        aws: {
          operation: 'ec2.rebootInstances',
          instanceId: process.env.AWS_EC2_INSTANCE_ID || 'i-your-instance-id',
        },
        type: 'restart',
        risk: 'medium',
        rollback: 'EC2 reboot cannot be rolled back; verify instance health and redeploy if boot fails',
      },
    ],
  },
  'aws-lambda-throttle': {
    title: 'Lambda Throttle Surge',
    target: 'aws.lambda.checkout-authorizer',
    environment: 'production',
    symptom: 'Lambda throttles increased while p95 latency crossed the checkout SLO.',
    rootCause: 'Reserved concurrency is too low for the current request burst.',
    riskScore: 32,
    mttrSavedMs: 22 * 60 * 1000,
    signals: [
      { name: 'aws.lambda.throttles', value: 184, threshold: 20, unit: 'count' },
      { name: 'http.server.duration.p95', value: 2800, threshold: 1000, unit: 'ms' },
      { name: 'checkout.error_rate', value: 9.8, threshold: 2, unit: '%' },
    ],
    actions: [
      {
        id: 'lambda-concurrency-bump',
        provider: 'aws',
        resource: 'checkout-authorizer',
        command: 'aws lambda put-function-concurrency --function-name checkout-authorizer --reserved-concurrent-executions 120',
        aws: {
          operation: 'lambda.putFunctionConcurrency',
          functionName: process.env.AWS_LAMBDA_FUNCTION_NAME || 'checkout-authorizer',
          reservedConcurrentExecutions: parseInt(process.env.AWS_LAMBDA_REMEDIATION_CONCURRENCY || '120', 10),
        },
        type: 'scale',
        risk: 'low',
        rollback: 'aws lambda put-function-concurrency --function-name checkout-authorizer --reserved-concurrent-executions 60',
      },
      {
        id: 'enable-sqs-buffer',
        provider: 'aws',
        resource: 'checkout-events',
        command: 'aws lambda update-event-source-mapping --uuid checkout-events --maximum-retry-attempts 3',
        type: 'stabilize',
        risk: 'medium',
        rollback: 'restore previous event-source mapping retry policy',
      },
    ],
  },
  'ecs-memory-leak': {
    title: 'ECS Memory Leak Containment',
    target: 'aws.ecs.payment-api',
    environment: 'production',
    symptom: 'Container memory saturation is rising with a matching restart loop.',
    rootCause: 'A recent payment-api build leaks heap under refund traffic.',
    riskScore: 46,
    mttrSavedMs: 34 * 60 * 1000,
    signals: [
      { name: 'container.memory.utilization', value: 94, threshold: 80, unit: '%' },
      { name: 'ecs.task.restarts', value: 17, threshold: 3, unit: 'count' },
      { name: 'payment.refund.duration.p99', value: 8200, threshold: 2500, unit: 'ms' },
    ],
    actions: [
      {
        id: 'ecs-rollback',
        provider: 'aws',
        resource: 'payment-api',
        command: 'aws ecs update-service --cluster prod --service payment-api --force-new-deployment --task-definition payment-api:previous',
        aws: {
          operation: 'ecs.forceNewDeployment',
          cluster: process.env.AWS_ECS_CLUSTER || 'prod',
          service: process.env.AWS_ECS_SERVICE || 'payment-api',
        },
        type: 'rollback',
        risk: 'medium',
        rollback: 'redeploy payment-api current task definition after heap fix',
      },
      {
        id: 'scale-payment-api',
        provider: 'aws',
        resource: 'payment-api',
        command: 'aws application-autoscaling put-scaling-policy --service-namespace ecs --resource-id service/prod/payment-api --policy-name incident-burst',
        aws: {
          operation: 'ecs.updateServiceDesiredCount',
          cluster: process.env.AWS_ECS_CLUSTER || 'prod',
          service: process.env.AWS_ECS_SERVICE || 'payment-api',
          desiredCount: parseInt(process.env.AWS_ECS_REMEDIATION_DESIRED_COUNT || '4', 10),
        },
        type: 'scale',
        risk: 'low',
        rollback: 'remove incident-burst scaling policy',
      },
    ],
  },
  'rds-connection-storm': {
    title: 'RDS Connection Storm Guard',
    target: 'aws.rds.orders-primary',
    environment: 'production',
    symptom: 'Database connections are exhausted and checkout traces show connection wait time.',
    rootCause: 'A deploy increased connection pool size across all API replicas.',
    riskScore: 58,
    mttrSavedMs: 41 * 60 * 1000,
    signals: [
      { name: 'aws.rds.database_connections', value: 492, threshold: 420, unit: 'count' },
      { name: 'db.client.connection.wait.p95', value: 1700, threshold: 300, unit: 'ms' },
      { name: 'orders.error_rate', value: 7.2, threshold: 1.5, unit: '%' },
    ],
    actions: [
      {
        id: 'reduce-pool-size',
        provider: 'kubernetes',
        resource: 'orders-api',
        command: 'kubectl set env deployment/orders-api DB_POOL_MAX=12 -n production',
        type: 'config',
        risk: 'medium',
        rollback: 'kubectl set env deployment/orders-api DB_POOL_MAX=40 -n production',
      },
      {
        id: 'enable-rds-proxy',
        provider: 'aws',
        resource: 'orders-primary',
        command: 'aws rds modify-db-proxy --db-proxy-name orders-proxy --require-tls',
        type: 'stabilize',
        risk: 'medium',
        rollback: 'restore previous proxy configuration',
      },
    ],
  },
};

function selectPlaybook(incidentType) {
  return INCIDENT_PLAYBOOKS[incidentType] || INCIDENT_PLAYBOOKS['aws-lambda-throttle'];
}

function buildGuardrails({ playbook, approvalMode, maxRiskScore }) {
  const blockers = [];

  if (playbook.riskScore > maxRiskScore) {
    blockers.push(`risk score ${playbook.riskScore} exceeds max ${maxRiskScore}`);
  }

  if (playbook.environment === 'production' && approvalMode !== 'auto') {
    blockers.push('production action requires approvalMode=auto');
  }

  return {
    approved: blockers.length === 0,
    blockers,
    controls: [
      'dry-run by default',
      'bounded blast radius',
      'explicit rollback command per action',
      'risk score gate',
      'trace-linked audit trail',
    ],
  };
}

async function simulateAction(action, execute) {
  return tracer.startActiveSpan('remediation.action', {
    attributes: {
      'remediation.action.id': action.id,
      'remediation.action.type': action.type,
      'remediation.action.provider': action.provider,
      'remediation.resource': action.resource,
      'remediation.execute': execute,
      'remediation.risk': action.risk,
    },
  }, async (span) => {
    const started = Date.now();

    await new Promise((resolve) => setTimeout(resolve, execute ? 180 : 60));

    const result = {
      id: action.id,
      provider: action.provider,
      resource: action.resource,
      type: action.type,
      status: execute ? 'simulated_executed' : 'dry_run_ready',
      command: action.command,
      rollback: action.rollback,
      durationMs: Date.now() - started,
    };

    span.setAttributes({
      'remediation.action.status': result.status,
      'remediation.action.duration.ms': result.durationMs,
    });
    span.setStatus({ code: SpanStatusCode.OK });
    span.end();

    return result;
  });
}

async function runAction({ action, execute, approvalToken, maxRiskScore, riskScore }) {
  if (action.provider === 'aws') {
    return executeAwsAction({ action, execute, approvalToken, maxRiskScore, riskScore });
  }

  return simulateAction(action, execute);
}

async function runRemediationAutopilot({
  incidentType = 'aws-lambda-throttle',
  approvalMode = 'manual',
  execute = false,
  maxRiskScore = 60,
  approvalToken = '',
} = {}) {
  const playbook = selectPlaybook(incidentType);

  return tracer.startActiveSpan('remediation.autopilot', {
    attributes: {
      'incident.type': incidentType,
      'remediation.target': playbook.target,
      'deployment.environment': playbook.environment,
      'remediation.execute.requested': execute,
      'remediation.approval.mode': approvalMode,
      'remediation.max.risk.score': maxRiskScore,
    },
  }, async (span) => {
    try {
      const guardrails = buildGuardrails({ playbook, approvalMode, maxRiskScore });
      const shouldExecute = execute && guardrails.approved;

      span.setAttributes({
        'remediation.title': playbook.title,
        'remediation.risk.score': playbook.riskScore,
        'remediation.guardrails.approved': guardrails.approved,
        'remediation.actions.count': playbook.actions.length,
        'remediation.mttr.saved.ms': playbook.mttrSavedMs,
      });

      recordRemediationPlan({
        incidentType,
        target: playbook.target,
        environment: playbook.environment,
        riskScore: playbook.riskScore,
        actionCount: playbook.actions.length,
        mttrSavedMs: playbook.mttrSavedMs,
      });

      const actionResults = [];
      for (const action of playbook.actions) {
        const execution = await runAction({
          action,
          execute: shouldExecute,
          approvalToken,
          maxRiskScore,
          riskScore: playbook.riskScore,
        });

        actionResults.push({
          id: action.id,
          provider: action.provider,
          resource: action.resource,
          type: action.type,
          status: execution.status,
          command: action.command,
          rollback: action.rollback,
          providerResponse: execution.providerResponse || null,
        });
      }

      const result = {
        incidentType,
        title: playbook.title,
        target: playbook.target,
        environment: playbook.environment,
        symptom: playbook.symptom,
        rootCause: playbook.rootCause,
        signals: playbook.signals,
        riskScore: playbook.riskScore,
        guardrails,
        mode: shouldExecute ? 'simulated_execute' : 'dry_run',
        mttrSavedMinutes: Math.round(playbook.mttrSavedMs / 60_000),
        actions: actionResults,
        pitch: 'SigNoz did not just detect the incident; it produced a guarded remediation plan with rollback, risk scoring, and traceable automation evidence.',
      };

      logger.info('Remediation autopilot completed', {
        incidentType,
        target: playbook.target,
        approved: guardrails.approved,
        mode: result.mode,
        riskScore: playbook.riskScore,
      });

      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      logger.error('Remediation autopilot failed', { incidentType, error: err.message, stack: err.stack });
      throw err;
    } finally {
      span.end();
    }
  });
}

function listRemediationPlaybooks() {
  return Object.entries(INCIDENT_PLAYBOOKS).map(([incidentType, playbook]) => ({
    incidentType,
    title: playbook.title,
    target: playbook.target,
    environment: playbook.environment,
    riskScore: playbook.riskScore,
    actionCount: playbook.actions.length,
    mttrSavedMinutes: Math.round(playbook.mttrSavedMs / 60_000),
  }));
}

module.exports = {
  runRemediationAutopilot,
  listRemediationPlaybooks,
  getAwsIntegrationStatus,
};
