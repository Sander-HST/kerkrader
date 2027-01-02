import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(root, file), 'utf8');

function block(source, header) {
  const start = source.indexOf(`${header} {`);
  assert.notEqual(start, -1, `missing ${header}`);
  const end = source.indexOf('\n}', start);
  assert.notEqual(end, -1, `unterminated ${header}`);
  return source.slice(start, end + 2);
}

test('rendered deployment managed policies preserve the original permissions and fit IAM limits', async () => {
  const iam = await read('infra/iam.tf');
  const baseline = await read('tests/fixtures/github-deploy-policy-baseline.tf.txt');
  const trust = await read('tests/fixtures/github-deploy-trust-baseline.tf.txt');
  assert.equal(`${block(iam, 'data "aws_iam_policy_document" "github_assume_role"')}\n`, trust);
  const variables = await read('infra/variables.tf');
  const subject = block(variables, 'variable "github_oidc_subject"');
  assert.equal(subject.match(/^\s*default\s*=\s*"([^"]+)"\s*$/m)?.[1],
    'repo:Sander-HST@244898903/kerkrader@1486887807:environment:production');
  assert.match(block(iam, 'resource "aws_iam_role" "github_deploy"'),
    /assume_role_policy\s*=\s*data\.aws_iam_policy_document\.github_assume_role\.json/);
  const managedResource = block(iam, 'resource "aws_iam_policy" "github_deploy"');
  assert.match(managedResource, /for_each\s*=\s*local\.github_deploy_policy_groups/);
  assert.match(managedResource, /policy\s*=\s*data\.aws_iam_policy_document\.github_deploy_managed\[each\.key\]\.json/);
  const attachment = block(iam, 'resource "aws_iam_role_policy_attachment" "github_deploy"');
  assert.match(attachment, /for_each\s*=\s*local\.github_deploy_policy_groups/);
  assert.match(attachment, /role\s*=\s*aws_iam_role\.github_deploy\.name/);
  assert.match(attachment, /policy_arn\s*=\s*aws_iam_policy\.github_deploy\[each\.key\]\.arn/);
  assert.match(block(iam, 'resource "aws_iam_policy" "github_deploy_policy_read"'),
    /policy\s*=\s*data\.aws_iam_policy_document\.github_deploy_policy_read\.json/);
  const readAttachment = block(iam, 'resource "aws_iam_role_policy_attachment" "github_deploy_policy_read"');
  assert.match(readAttachment, /role\s*=\s*aws_iam_role\.github_deploy\.name/);
  assert.match(readAttachment, /policy_arn\s*=\s*aws_iam_policy\.github_deploy_policy_read\.arn/);
  const terraformSources = await Promise.all((await readdir(path.join(root, 'infra')))
    .filter((name) => name.endsWith('.tf'))
    .map((name) => read(`infra/${name}`)));
  const roleBindings = terraformSources.flatMap((source) =>
    [...source.matchAll(/^resource "(aws_iam_(?:role_policy|role_policy_attachment|policy_attachment))" "([^"]+)" \{\n[\s\S]*?^\}/gm)]
      .filter(([body]) => /aws_iam_role\.github_deploy\.(?:id|name)\b/.test(body))
      .map(([, type, name]) => `${type}.${name}`));
  assert.deepEqual(roleBindings.sort(), [
    'aws_iam_role_policy_attachment.github_deploy',
    'aws_iam_role_policy_attachment.github_deploy_policy_read',
  ], 'deployment role must have no inline policies or other managed-policy attachments');
  const inlinePolicies = [
    { source: iam, name: 'lambda_runtime', role: 'lambda' },
    { source: iam, name: 'github_map_publisher', role: 'github_map_publisher' },
    { source: await read('infra/lambda.tf'), name: 'media_cleanup_lambda_runtime', role: 'media_cleanup_lambda' },
  ];
  const inlineResources = terraformSources.flatMap((source) =>
    [...source.matchAll(/^resource "aws_iam_role_policy" "([^"]+)" \{/gm)].map(([, name]) => name));
  assert.deepEqual(inlineResources.sort(), inlinePolicies.map(({ name }) => name).sort(),
    'every retained inline role policy must be included in the quota check');
  for (const { source, name, role } of inlinePolicies) {
    const resource = block(source, `resource "aws_iam_role_policy" "${name}"`);
    assert.match(resource, new RegExp(`role\\s*=\\s*aws_iam_role\\.${role}\\.id\\b`));
    assert.match(resource, new RegExp(`policy\\s*=\\s*data\\.aws_iam_policy_document\\.${name}\\.json\\b`));
  }

  const account = '123456789012';
  const region = 'eu-west-1';
  // The longest managed-policy suffix leaves 36 characters for the prefix.
  const prefix = 'p'.repeat(36);
  const bucket = (suffix) => `${'b'.repeat(63 - suffix.length)}${suffix}`;
  const siteBucket = bucket('site');
  const mediaBucket = bucket('media');
  const mapsBucket = bucket('maps');
  const table = (letter) => `arn:aws:dynamodb:${region}:${account}:table/${letter.repeat(255)}`;
  const role = (name) => `arn:aws:iam::${account}:role/${prefix}-${name}`;
  const log = (name) => `arn:aws:logs:${region}:${account}:log-group:/aws/lambda/${prefix}-${name}`;
  const cloudfrontId = 'a'.repeat(36);
  const refs = {
    'var.aws_region': region,
    'var.terraform_state_bucket': bucket('state'),
    'data.aws_caller_identity.current.account_id': account,
    'data.aws_route53_zone.site.zone_id': 'Z'.repeat(32),
    'data.aws_iam_openid_connect_provider.github.arn': `arn:aws:iam::${account}:oidc-provider/token.actions.githubusercontent.com`,
    'data.aws_secretsmanager_secret.admin_session.arn': `arn:aws:secretsmanager:${region}:${account}:secret:${'s'.repeat(512)}-AbCdEf`,
    'data.aws_secretsmanager_secret.research_pepper.arn': `arn:aws:secretsmanager:${region}:${account}:secret:${'r'.repeat(512)}-AbCdEf`,
    'local.name_prefix': prefix,
    'local.site_bucket': siteBucket,
    'local.media_bucket': mediaBucket,
    'local.maps_bucket': mapsBucket,
    'local.dynamodb_churches_table_arn': table('c'),
    'local.dynamodb_sessions_table_arn': table('s'),
    'local.dynamodb_challenges_table_arn': table('d'),
    'local.lambda_log_group_arn': log('nitro'),
    'aws_dynamodb_table.churches.arn': table('c'),
    'aws_dynamodb_table.research_integrations.arn': table('r'),
    'aws_dynamodb_table.media_cleanups.arn': table('m'),
    'aws_s3_bucket.site.arn': `arn:aws:s3:::${siteBucket}`,
    'aws_s3_bucket.media.arn': `arn:aws:s3:::${mediaBucket}`,
    'aws_s3_bucket.maps.arn': `arn:aws:s3:::${mapsBucket}`,
    'aws_iam_role.lambda.arn': role('lambda'),
    'aws_iam_role.media_cleanup_lambda.arn': role('media-cleanup-lambda'),
    'aws_iam_role.github_deploy.arn': role('github-deploy'),
    'aws_iam_role.github_map_publisher.arn': role('github-map-publisher'),
    'aws_iam_policy.lambda_runtime_boundary.arn': `arn:aws:iam::${account}:policy/${prefix}-lambda-runtime-boundary`,
    'aws_lambda_function.nitro.arn': `arn:aws:lambda:${region}:${account}:function:${prefix}-nitro`,
    'aws_cloudwatch_log_group.api.arn': log('api'),
    'aws_cloudwatch_log_group.lambda.arn': log('nitro'),
    'aws_cloudwatch_log_group.media_cleanup_lambda.arn': log('media-cleanup'),
    'aws_cloudfront_distribution.site.id': 'D'.repeat(14),
    'aws_cloudfront_distribution.site.arn': `arn:aws:cloudfront::${account}:distribution/${'D'.repeat(14)}`,
    ...Object.fromEntries(['static', 'api_disabled', 'media', 'maps_immutable', 'maps_active'].map((name) =>
      [`aws_cloudfront_cache_policy.${name}.id`, cloudfrontId])),
    ...Object.fromEntries(['site', 'media', 'maps'].map((name) =>
      [`aws_cloudfront_origin_access_control.${name}.id`, 'E'.repeat(14)])),
    ...Object.fromEntries(['api', 'maps'].map((name) =>
      [`aws_cloudfront_origin_request_policy.${name}.id`, cloudfrontId])),
  };
  const values = Object.fromEntries(Object.values(refs).map((value, index) => [`v${index}`, value]));
  const refNames = Object.fromEntries(Object.keys(refs).map((key, index) => [key, `local.fixture_values.v${index}`]));
  const resolve = (text) => text.replace(
    /\b(?:data\.aws_[a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+|aws_[a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+|local\.[a-z0-9_]+|var\.[a-z0-9_]+)\b/g,
    (ref) => {
      if (ref === 'local.github_deploy_policy_groups') return ref;
      assert.ok(refNames[ref], `unresolved fixture reference ${ref}`);
      return refNames[ref];
    }
  );
  const source = block(iam, 'data "aws_iam_policy_document" "github_deploy"');
  const groups = block(iam, 'locals');
  const managed = block(iam, 'data "aws_iam_policy_document" "github_deploy_managed"');
  const policyRead = block(iam, 'data "aws_iam_policy_document" "github_deploy_policy_read"');
  const baselineBlock = baseline.replace('"github_deploy"', '"baseline"');
  const module = `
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
locals { fixture_values = ${JSON.stringify(values)} }
${resolve(baselineBlock)}
${resolve(source)}
${groups}
${managed}
${resolve(policyRead)}
${inlinePolicies.map(({ source, name }) => resolve(block(source, `data "aws_iam_policy_document" "${name}"`))).join('\n')}
output "baseline" { value = jsondecode(data.aws_iam_policy_document.baseline.json) }
output "source" { value = jsondecode(data.aws_iam_policy_document.github_deploy.json) }
output "groups" { value = local.github_deploy_policy_groups }
output "policies" { value = { for k, v in data.aws_iam_policy_document.github_deploy_managed : k => jsondecode(v.json) } }
output "read" { value = jsondecode(data.aws_iam_policy_document.github_deploy_policy_read.json) }
output "inline" { value = { ${inlinePolicies.map(({ name }) => `"${name}" = jsondecode(data.aws_iam_policy_document.${name}.json)`).join(', ')} } }
`;
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'kerkrader-iam-policy-'));
  try {
    await mkdir(path.join(scratch, 'tmp'));
    await writeFile(path.join(scratch, 'main.tf'), module);
    const env = { ...process.env, TMPDIR: path.join(scratch, 'tmp'), TF_IN_AUTOMATION: '1' };
    const terraform = process.env.TERRAFORM_BIN || 'terraform';
    const run = (...args) => execFileSync(terraform, args, { cwd: scratch, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    run('init', '-backend=false', '-input=false', '-no-color', `-plugin-dir=${path.join(root, 'infra/.terraform/providers')}`);
    run('plan', '-out=policy.plan', '-input=false', '-refresh=false', '-no-color');
    const outputs = JSON.parse(run('show', '-json', 'policy.plan')).planned_values.outputs;
    const original = outputs.baseline.value;
    const rendered = outputs.source.value;
    const partition = outputs.groups.value;
    const policies = outputs.policies.value;
    const newSecretStatement = rendered.Statement.find((statement) => statement.Sid === 'ReadResearchPepperSecretMetadata');
    assert.equal(newSecretStatement.Effect, 'Allow');
    assert.deepEqual([newSecretStatement.Action].flat().sort(), ['secretsmanager:DescribeSecret', 'secretsmanager:GetResourcePolicy']);
    assert.deepEqual([newSecretStatement.Resource].flat(), [refs['data.aws_secretsmanager_secret.research_pepper.arn']]);
    const invocationPolicyStatement = rendered.Statement.find((statement) => statement.Sid === 'ManageNitroInvocationPolicy');
    assert.equal(invocationPolicyStatement.Effect, 'Allow');
    assert.deepEqual([invocationPolicyStatement.Action].flat().sort(), ['lambda:GetResourcePolicy', 'lambda:PutResourcePolicy']);
    assert.deepEqual([invocationPolicyStatement.Resource].flat(), [`arn:aws:lambda:${region}:${account}:function:${prefix}-nitro`]);
    assert.deepEqual(rendered.Statement.filter((statement) =>
      !['ReadResearchPepperSecretMetadata', 'ManageNitroInvocationPolicy'].includes(statement.Sid)), original.Statement);
    assert.equal(original.Statement.length, 32);
    assert.deepEqual(Object.keys(partition).sort(), ['control_plane', 'data_control', 'delivery', 'runtime']);
    const attachmentCount = Object.keys(partition).length + 1;
    assert.equal(attachmentCount, 5);
    assert.ok(attachmentCount <= 10, 'deployment role exceeds the default IAM managed-policy attachment quota');
    const expectedSids = rendered.Statement.map((statement) => statement.Sid);
    assert.equal(new Set(expectedSids).size, expectedSids.length);
    const assigned = Object.values(partition).flat();
    assert.deepEqual([...assigned].sort(), [...expectedSids].sort(), 'groups must partition all original Sids exactly once');
    assert.deepEqual(Object.keys(policies).sort(), Object.keys(partition).sort());
    const renderedStatements = Object.values(policies).flatMap((policy) => policy.Statement);
    const bySid = (a, b) => a.Sid.localeCompare(b.Sid);
    assert.deepEqual(renderedStatements.sort(bySid), [...rendered.Statement].sort(bySid));
    const sizes = {};
    for (const [name, policy] of Object.entries(policies)) {
      assert.deepEqual(policy.Statement.map((statement) => statement.Sid).sort(), [...partition[name]].sort());
      sizes[name] = JSON.stringify(policy).length;
      console.log(`Managed policy ${name}: ${sizes[name]}/6144 characters`);
    }
    const readPolicy = outputs.read.value;
    assert.equal(readPolicy.Statement.length, 1);
    const readStatement = readPolicy.Statement[0];
    assert.equal(readStatement.Effect, 'Allow');
    assert.deepEqual([readStatement.Action].flat().sort(), ['iam:GetPolicy', 'iam:GetPolicyVersion']);
    const expectedArns = [...Object.keys(partition), 'policy-read'].map((name) =>
      `arn:aws:iam::${account}:policy/${prefix}-github-deploy-${name}`);
    assert.deepEqual([readStatement.Resource].flat().sort(), expectedArns.sort());
    const readSize = JSON.stringify(readPolicy).length;
    console.log(`Managed policy policy-read: ${readSize}/6144 characters`);
    assert.ok(readSize <= 6144 - 1024, 'policy-read must retain 1,024 characters of headroom');
    for (const [name, size] of Object.entries(sizes)) {
      assert.ok(size <= 6144 - 1024, `${name} must retain 1,024 characters of headroom: ${size}`);
    }
    const inlineSizesByRole = {};
    for (const { name, role } of inlinePolicies) {
      inlineSizesByRole[role] = (inlineSizesByRole[role] ?? 0) + JSON.stringify(outputs.inline.value[name]).length;
    }
    for (const [role, size] of Object.entries(inlineSizesByRole)) {
      console.log(`Inline policies for ${role}: ${size}/10240 characters`);
      assert.ok(size <= 10240, `${role} exceeds the aggregate inline-policy limit: ${size}`);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
