'use strict';
/**
 * awsRemediation.js - bounded AWS action executor
 *
 * This file is intentionally small and explicit. Production remediation must
 * never execute arbitrary shell commands from an LLM response. Only typed
 * operations below are allowed, and every operation is gated by environment
 * flags, resource allowlists, approval tokens, and risk limits.
 */

const { trace, SpanStatusCode } = require('@opentelemetry/api');
const logger = require('../logger');

const tracer = trace.getTracer('sre-copilot-aws-remediation', '1.0.0');

function parseCsv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getAwsConfig() {
  return {
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1',
    executionEnabled: process.env.REMEDIATION_EXECUTION_ENABLED === 'true',
    approvalToken: process.env.REMEDIATION_APPROVAL_TOKEN || '',
    allowedResources: parseCsv(process.env.REMEDIATION_ALLOWED_RESOURCES),
  };
}

function getAwsIntegrationStatus() {
  const config = getAwsConfig();
  return {
    region: config.region,
    executionEnabled: config.executionEnabled,
    approvalTokenConfigured: Boolean(config.approvalToken),
    allowedResources: config.allowedResources,
    supportedOperations: [
      'lambda.putFunctionConcurrency',
      'ecs.updateServiceDesiredCount',
      'ecs.forceNewDeployment',
      'ec2.describeInstanceStatus',
      'ec2.rebootInstances',
    ],
  };
}

function assertExecutionAllowed({ action, approvalToken, maxRiskScore, riskScore }) {
  const config = getAwsConfig();

  if (!config.executionEnabled) {
    throw new Error('real AWS execution is disabled; set REMEDIATION_EXECUTION_ENABLED=true');
  }

  if (!config.approvalToken) {
    throw new Error('REMEDIATION_APPROVAL_TOKEN is not configured');
  }

  if (approvalToken !== config.approvalToken) {
    throw new Error('invalid remediation approval token');
  }

  if (riskScore > maxRiskScore) {
    throw new Error(`risk score ${riskScore} exceeds max ${maxRiskScore}`);
  }

  if (!config.allowedResources.includes(action.resource)) {
    throw new Error(`resource ${action.resource} is not in REMEDIATION_ALLOWED_RESOURCES`);
  }

  return config;
}

function loadAwsSdk(operation) {
  try {
    if (operation.startsWith('lambda.')) {
      return require('@aws-sdk/client-lambda');
    }
    if (operation.startsWith('ecs.')) {
      return require('@aws-sdk/client-ecs');
    }
    if (operation.startsWith('ec2.')) {
      return require('@aws-sdk/client-ec2');
    }
  } catch (err) {
    throw new Error(`AWS SDK dependency missing. Run npm install before executing real AWS actions. ${err.message}`);
  }

  throw new Error(`unsupported AWS operation: ${operation}`);
}

async function executeLambdaAction({ action, region }) {
  const {
    LambdaClient,
    GetFunctionConcurrencyCommand,
    PutFunctionConcurrencyCommand,
  } = loadAwsSdk(action.aws.operation);

  const client = new LambdaClient({ region });

  if (action.aws.operation !== 'lambda.putFunctionConcurrency') {
    throw new Error(`unsupported Lambda operation: ${action.aws.operation}`);
  }

  const before = await client.send(new GetFunctionConcurrencyCommand({
    FunctionName: action.aws.functionName,
  })).catch((err) => {
    if (err.name === 'ResourceNotFoundException') throw err;
    return {};
  });

  const response = await client.send(new PutFunctionConcurrencyCommand({
    FunctionName: action.aws.functionName,
    ReservedConcurrentExecutions: action.aws.reservedConcurrentExecutions,
  }));

  return {
    providerResponse: {
      previousReservedConcurrentExecutions: before.ReservedConcurrentExecutions ?? null,
      reservedConcurrentExecutions: response.ReservedConcurrentExecutions,
    },
  };
}

async function executeEcsAction({ action, region }) {
  const {
    ECSClient,
    DescribeServicesCommand,
    UpdateServiceCommand,
  } = loadAwsSdk(action.aws.operation);

  const client = new ECSClient({ region });
  const describe = await client.send(new DescribeServicesCommand({
    cluster: action.aws.cluster,
    services: [action.aws.service],
  }));

  const service = describe.services?.[0];
  if (!service) {
    throw new Error(`ECS service not found: ${action.aws.cluster}/${action.aws.service}`);
  }

  const update = {
    cluster: action.aws.cluster,
    service: action.aws.service,
  };

  if (action.aws.operation === 'ecs.updateServiceDesiredCount') {
    update.desiredCount = action.aws.desiredCount;
  } else if (action.aws.operation === 'ecs.forceNewDeployment') {
    update.forceNewDeployment = true;
  } else {
    throw new Error(`unsupported ECS operation: ${action.aws.operation}`);
  }

  const response = await client.send(new UpdateServiceCommand(update));

  return {
    providerResponse: {
      previousDesiredCount: service.desiredCount,
      desiredCount: response.service?.desiredCount,
      deploymentCount: response.service?.deployments?.length || 0,
    },
  };
}

async function executeEc2Action({ action, region }) {
  const {
    EC2Client,
    DescribeInstanceStatusCommand,
    RebootInstancesCommand,
  } = loadAwsSdk(action.aws.operation);

  const client = new EC2Client({ region });
  const instanceIds = [action.aws.instanceId];

  const status = await client.send(new DescribeInstanceStatusCommand({
    InstanceIds: instanceIds,
    IncludeAllInstances: true,
  }));

  const instanceStatus = status.InstanceStatuses?.[0];

  if (action.aws.operation === 'ec2.describeInstanceStatus') {
    return {
      providerResponse: {
        instanceId: action.aws.instanceId,
        instanceState: instanceStatus?.InstanceState?.Name || 'unknown',
        systemStatus: instanceStatus?.SystemStatus?.Status || 'unknown',
        instanceStatus: instanceStatus?.InstanceStatus?.Status || 'unknown',
      },
    };
  }

  if (action.aws.operation !== 'ec2.rebootInstances') {
    throw new Error(`unsupported EC2 operation: ${action.aws.operation}`);
  }

  await client.send(new RebootInstancesCommand({ InstanceIds: instanceIds }));

  return {
    providerResponse: {
      instanceId: action.aws.instanceId,
      previousInstanceState: instanceStatus?.InstanceState?.Name || 'unknown',
      rebootRequested: true,
    },
  };
}

async function executeAwsAction({ action, execute, approvalToken, maxRiskScore, riskScore }) {
  return tracer.startActiveSpan('aws.remediation.action', {
    attributes: {
      'aws.operation': action.aws?.operation || 'none',
      'aws.resource': action.resource,
      'remediation.execute': execute,
    },
  }, async (span) => {
    const started = Date.now();
    let failed = false;

    try {
      if (!action.aws) {
        return {
          status: execute ? 'unsupported_provider' : 'dry_run_ready',
          providerResponse: null,
        };
      }

      if (!execute) {
        return {
          status: 'dry_run_ready',
          providerResponse: {
            operation: action.aws.operation,
            region: getAwsConfig().region,
          },
        };
      }

      const config = assertExecutionAllowed({ action, approvalToken, maxRiskScore, riskScore });
      let result;
      if (action.aws.operation.startsWith('lambda.')) {
        result = await executeLambdaAction({ action, region: config.region });
      } else if (action.aws.operation.startsWith('ecs.')) {
        result = await executeEcsAction({ action, region: config.region });
      } else {
        result = await executeEc2Action({ action, region: config.region });
      }

      return {
        status: 'executed',
        ...result,
      };
    } catch (err) {
      failed = true;
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      logger.error('AWS remediation action failed', {
        actionId: action.id,
        resource: action.resource,
        operation: action.aws?.operation,
        error: err.message,
      });
      throw err;
    } finally {
      span.setAttribute('aws.action.duration.ms', Date.now() - started);
      if (!failed) {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      span.end();
    }
  });
}

module.exports = {
  executeAwsAction,
  getAwsIntegrationStatus,
};
