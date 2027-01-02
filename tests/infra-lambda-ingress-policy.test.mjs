import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function block(source, header) {
  const start = source.indexOf(`${header} {`);
  assert.notEqual(start, -1, `missing ${header}`);
  let depth = 0;
  for (let index = source.indexOf('{', start); index < source.length; index++) {
    if (source[index] === '{') depth++;
    if (source[index] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unterminated ${header}`);
}

function matches(pattern, value) {
  if (typeof value !== 'string') return false;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`).test(value);
}

function permitsInvocation(policy, resourceArn, {
  principalServiceName, sourceArn, identityAllowed = false, action = 'lambda:InvokeFunction',
}) {
  const isInvocationForFunction = (statement) =>
    [statement.Action].flat().includes(action) &&
    [statement.Resource].flat().some((arn) =>
      matches(arn, resourceArn));
  const denied = policy.Statement.some((statement) => {
    if (statement.Effect !== 'Deny' || !isInvocationForFunction(statement)) return false;
    if (statement.Condition.StringNotEquals?.['aws:PrincipalServiceName']) {
      const expected = [statement.Condition.StringNotEquals['aws:PrincipalServiceName']].flat();
      if (principalServiceName === undefined || !expected.includes(principalServiceName)) return true;
    }
    if (statement.Condition.ArnNotLike?.['aws:SourceArn']) {
      const expected = [statement.Condition.ArnNotLike['aws:SourceArn']].flat();
      if (sourceArn === undefined || !expected.some((pattern) => matches(pattern, sourceArn))) return true;
    }
    return false;
  });
  if (denied) return false;

  return identityAllowed || policy.Statement.some((statement) =>
    statement.Effect === 'Allow' &&
    isInvocationForFunction(statement) &&
    statement.Principal?.Service === 'apigateway.amazonaws.com' &&
    [statement.Condition?.ArnLike?.['aws:SourceArn']].flat().some((pattern) => matches(pattern, sourceArn)));
}

const accountId = '123456789012';
const region = 'eu-west-1';
const functionArn = `arn:aws:lambda:${region}:${accountId}:function:kerkrader-production-nitro`;
const apiExecutionArn = `arn:aws:execute-api:${region}:${accountId}:a1b2c3d4`;

test('Nitro invocation resource policy renders explicit API Gateway allow and denies unapproved invocations', async () => {
  const gateway = await readFile(path.join(root, 'infra/api-gateway.tf'), 'utf8');
  const policySource = block(gateway, 'data "aws_iam_policy_document" "nitro_invocation"')
    .replaceAll('aws_lambda_function.nitro.arn', 'local.function_arn')
    .replaceAll('aws_apigatewayv2_api.http.execution_arn', 'local.api_execution_arn');
  const resourceSource = block(gateway, 'resource "aws_lambda_resource_policy" "api"');
  assert.match(resourceSource, /resource_arn\s*=\s*aws_lambda_function\.nitro\.arn/);
  assert.match(resourceSource, /prevent_destroy\s*=\s*true/);

  const scratch = await mkdtemp(path.join(os.tmpdir(), 'kerkrader-lambda-policy-'));
  try {
    const config = `
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}
provider "aws" {
  region                      = "${region}"
  access_key                  = "fixture"
  secret_key                  = "fixture"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}
locals {
  function_arn     = "${functionArn}"
  api_execution_arn = "${apiExecutionArn}"
}
${policySource}
output "policy" { value = jsondecode(data.aws_iam_policy_document.nitro_invocation.json) }
`;
    await writeFile(path.join(scratch, 'main.tf'), config);
    const env = { ...process.env, TF_IN_AUTOMATION: '1' };
    const terraform = process.env.TERRAFORM_BIN || 'terraform';
    const run = (...args) => execFileSync(terraform, args, {
      cwd: scratch,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    run('init', '-backend=false', '-input=false', '-no-color',
      `-plugin-dir=${path.join(root, 'infra/.terraform/providers')}`);
    run('plan', '-out=policy.plan', '-input=false', '-refresh=false', '-no-color');
    const plan = JSON.parse(run('show', '-json', 'policy.plan'));
    const policy = plan.planned_values.outputs.policy.value;
    const allow = policy.Statement.find((statement) => statement.Sid === 'AllowApprovedHttpApi');
    const denyPrincipal = policy.Statement.find((statement) => statement.Sid === 'DenyNonHttpApiInvocationPrincipals');
    const denySource = policy.Statement.find((statement) => statement.Sid === 'DenyUnapprovedHttpApiSources');
    assert.ok(allow && denyPrincipal && denySource);
    assert.equal(allow.Effect, 'Allow');
    assert.equal(allow.Principal.Service, 'apigateway.amazonaws.com');
    assert.deepEqual([allow.Action].flat(), ['lambda:InvokeFunction']);
    assert.deepEqual([allow.Resource].flat(), [functionArn]);
    assert.equal(allow.Condition.ArnLike['aws:SourceArn'], `${apiExecutionArn}/$default/*/api/*`);
    assert.equal(denyPrincipal.Effect, 'Deny');
    assert.deepEqual([denyPrincipal.Action].flat().sort(), ['lambda:InvokeAsync', 'lambda:InvokeFunction']);
    assert.deepEqual([denyPrincipal.Resource].flat().sort(), [functionArn, `${functionArn}:*`].sort());
    assert.equal(denyPrincipal.Condition.StringNotEquals['aws:PrincipalServiceName'], 'apigateway.amazonaws.com');
    assert.equal(denySource.Effect, 'Deny');
    assert.deepEqual([denySource.Action].flat(), ['lambda:InvokeFunction']);
    assert.deepEqual([denySource.Resource].flat().sort(), [functionArn, `${functionArn}:*`].sort());
    assert.equal(denySource.Condition.ArnNotLike['aws:SourceArn'], `${apiExecutionArn}/$default/*/api/*`);

    const invoke = (resourceArn, principalServiceName, sourceArn) =>
      permitsInvocation(policy, resourceArn, { principalServiceName, sourceArn });
    assert.equal(invoke(functionArn, 'apigateway.amazonaws.com',
      `${apiExecutionArn}/$default/GET/api/integrations/research/churches`), true);
    assert.equal(invoke(functionArn, 'apigateway.amazonaws.com',
      `${apiExecutionArn}/$default/GET/churches`), false, 'non-API paths are denied');
    assert.equal(invoke(functionArn, 'apigateway.amazonaws.com', undefined), false, 'missing source ARN is denied');
    assert.equal(invoke(functionArn, 'apigateway.amazonaws.com',
      `${apiExecutionArn}/prod/GET/api/integrations/research/churches`), false, 'wrong stage is denied');
    assert.equal(invoke(functionArn, 'apigateway.amazonaws.com',
      `arn:aws:execute-api:${region}:999999999999:a1b2c3d4/$default/GET/path`), false,
    'wrong source account/API is denied');
    assert.equal(invoke(functionArn, undefined,
      `${apiExecutionArn}/$default/GET/api/integrations/research/churches`), false,
    'direct IAM invocation remains denied even with a matching-looking source ARN');
    assert.equal(invoke(functionArn, 'events.amazonaws.com',
      `${apiExecutionArn}/$default/GET/api/integrations/research/churches`), false,
    'other AWS services remain denied');
    assert.equal(invoke(`${functionArn}:42`, undefined, undefined), false,
      'direct invocation of a qualified version remains denied by the whole-function policy');
    assert.equal(invoke(`${functionArn}:production`, undefined, undefined), false,
      'direct invocation of a qualified alias remains denied by the whole-function policy');

    const approvedSource = `${apiExecutionArn}/$default/GET/api/integrations/research/churches`;
    const withoutDeny = (sid) => ({
      ...policy,
      Statement: policy.Statement.filter((statement) => statement.Sid !== sid),
    });
    for (const arn of [functionArn, `${functionArn}:42`, `${functionArn}:production`]) {
      for (const action of ['lambda:InvokeFunction', 'lambda:InvokeAsync']) {
        const direct = { identityAllowed: true, sourceArn: approvedSource, action };
        assert.equal(permitsInvocation(policy, arn, direct), false, `${action} direct call to ${arn} is denied`);
        assert.equal(permitsInvocation(withoutDeny(denyPrincipal.Sid), arn, direct), true,
          `${action} direct call to ${arn} is allowed without the principal deny`);
      }
      const wrongSource = { identityAllowed: true, principalServiceName: 'apigateway.amazonaws.com' };
      assert.equal(permitsInvocation(policy, arn, wrongSource), false, `missing source for ${arn} is denied`);
      assert.equal(permitsInvocation(withoutDeny(denySource.Sid), arn, wrongSource), true,
        `missing source for ${arn} is allowed without the source deny`);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
