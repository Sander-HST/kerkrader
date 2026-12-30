import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

function policyStatements(source, policyName) {
  const start = source.indexOf(`data "aws_iam_policy_document" "${policyName}"`);
  assert.notEqual(start, -1, `missing IAM policy document ${policyName}`);
  const end = source.indexOf('\n}', start);
  assert.notEqual(end, -1, `unterminated IAM policy document ${policyName}`);
  const policy = source.slice(start, end);
  return [...policy.matchAll(/^ {2}statement \{\n([\s\S]*?)^ {2}\}/gm)].map(([, body]) => {
    const sid = body.match(/sid\s*=\s*"([^"]+)"/)?.[1];
    const actionBody = body.match(/actions\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    const resourceBody = body.match(/resources\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    assert.ok(sid, 'IAM statement is missing a sid');
    return {
      sid,
      actions: [...actionBody.matchAll(/"([^"]+)"/g)].map(([, action]) => action),
      resources: [...resourceBody.matchAll(/"([^"]+)"|([A-Za-z_][A-Za-z0-9_$.]*)/g)]
        .map(([, quoted, reference]) => quoted ?? reference),
    };
  });
}

test('Lambda runtime IAM is bounded to challenge, church, research, media cleanup, media storage, and admin-secret operations', async () => {
  const iam = await read('infra/iam.tf');
  const runtime = policyStatements(
    iam,
    'lambda_runtime'
  );
  const expected = {
    WriteFunctionLogs: {
      actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
      resources: ['${local.lambda_log_group_arn}:*'],
    },
    AccessChurchesTable: {
      actions: ['dynamodb:ConditionCheckItem', 'dynamodb:DescribeTable', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Scan'],
      resources: ['local.dynamodb_churches_table_arn'],
    },
    AccessResearchIntegrationRecords: {
      actions: ['dynamodb:ConditionCheckItem', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Scan', 'dynamodb:UpdateItem'],
      resources: ['aws_dynamodb_table.research_integrations.arn'],
    },
    AccessGameSessionsTable: {
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
      resources: ['local.dynamodb_sessions_table_arn'],
    },
    AccessMediaCleanupRecords: {
      actions: ['dynamodb:DeleteItem', 'dynamodb:PutItem'],
      resources: ['aws_dynamodb_table.media_cleanups.arn'],
    },
    AccessDailyChallengesTable: {
      actions: ['dynamodb:ConditionCheckItem', 'dynamodb:DescribeTable', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Scan'],
      resources: ['local.dynamodb_challenges_table_arn'],
    },
    AccessAdminSessionSecret: {
      actions: ['secretsmanager:GetSecretValue'],
      resources: ['data.aws_secretsmanager_secret.admin_session.arn'],
    },
    AccessResearchPepperSecret: {
      actions: ['secretsmanager:GetSecretValue'],
      resources: ['data.aws_secretsmanager_secret.research_pepper.arn'],
    },
    WriteChurchMedia: {
      actions: ['s3:DeleteObject', 's3:PutObject'],
      resources: ['arn:aws:s3:::${local.media_bucket}/media/churches/*'],
    },
  };
  assert.deepEqual(runtime.map(({ sid }) => sid).sort(), Object.keys(expected).sort());
  for (const statement of runtime) {
    assert.deepEqual(statement.actions.sort(), expected[statement.sid].actions.sort(), statement.sid);
    assert.deepEqual(statement.resources, expected[statement.sid].resources, statement.sid);
  }
  assert.ok(!runtime.some(({ actions }) => actions.includes('dynamodb:TransactWriteItems')));

  assert.match(iam, /permissions_boundary\s+=\s+aws_iam_policy\.lambda_runtime_boundary\.arn/);
  assert.match(iam, /policy\s+=\s+data\.aws_iam_policy_document\.lambda_runtime\.json/);
  assert.match(iam, /prevent_destroy\s+=\s+true/);

  const locals = await read('infra/locals.tf');
  assert.match(locals, /arn:aws:dynamodb:\$\{var\.aws_region\}:\$\{data\.aws_caller_identity\.current\.account_id\}:table\/\$\{var\.dynamodb_challenges_table_name\}/);
  const researchTable = await read('infra/dynamodb.tf');
  assert.match(researchTable, /resource "aws_dynamodb_table" "research_integrations"/);
  assert.match(researchTable, /resource "aws_dynamodb_table" "research_integrations"[\s\S]*?attribute\s+\{\s+name\s+=\s+"id"\s+type\s+=\s+"S"/);
  assert.match(researchTable, /resource "aws_dynamodb_table" "media_cleanups"[\s\S]*?attribute\s+\{\s+name\s+=\s+"id"\s+type\s+=\s+"S"/);
  const lambda = await read('infra/lambda.tf');
  assert.match(lambda, /NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE\s+=\s+aws_dynamodb_table\.research_integrations\.name/);
  assert.match(lambda, /NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE\s+=\s+aws_dynamodb_table\.media_cleanups\.name/);
});

test('Secrets Manager value and auth fields are not Terraform inputs or Lambda environment values', async () => {
  const variables = await read('infra/variables.tf');
  const tfvars = await read('infra/terraform.tfvars.example');
  const lambda = await read('infra/lambda.tf');
  const locals = await read('infra/locals.tf');
  const iam = await read('infra/iam.tf');
  assert.match(locals, /data "aws_secretsmanager_secret" "admin_session"/);
  assert.doesNotMatch(`${locals}\n${iam}`, /resource "aws_secretsmanager_secret(?:_version)?"/);
  assert.match(lambda, /NUXT_ADMIN_SECRET_ID\s+=\s+data\.aws_secretsmanager_secret\.admin_session\.arn/);
  assert.match(lambda, /NUXT_RESEARCH_SECRET_ID\s+=\s+data\.aws_secretsmanager_secret\.research_pepper\.arn/);
  assert.match(lambda, /data\.aws_secretsmanager_secret\.research_pepper\.arn != data\.aws_secretsmanager_secret\.admin_session\.arn/);
  assert.doesNotMatch(lambda, /NUXT_RESEARCH_TOKEN_PEPPER\s*=/);
  assert.doesNotMatch(lambda, /NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS\s*=/);
  assert.match(locals, /data "aws_secretsmanager_secret" "research_pepper"/);
  assert.doesNotMatch(locals, /aws_secretsmanager_secret_version/);
  assert.match(lambda, /NUXT_APP_URL\s+=\s+"https:\/\/\$\{var\.domain_name\}"/);
  assert.match(lambda, /NUXT_PUBLIC_MEDIA_BASE_URL\s+=\s+"\/"/);
  for (const authField of [
    'NUXT_APP_SECRET',
    'NUXT_OAUTH_GOOGLE_CLIENT_ID',
    'NUXT_OAUTH_GOOGLE_CLIENT_SECRET',
    'NUXT_ADMIN_EMAILS',
  ]) {
    assert.doesNotMatch(tfvars, new RegExp(`\\b${authField}\\s*=`));
    assert.doesNotMatch(lambda, new RegExp(`\\b${authField}\\s*=`));
  }
  for (const inputName of ['admin_emails', 'oauth_google_client_id', 'oauth_google_client_secret']) {
    assert.doesNotMatch(variables, new RegExp(`variable\\s+"${inputName}"`));
    assert.doesNotMatch(tfvars, new RegExp(`\\b${inputName}\\s*=`));
  }

  const deployStatements = policyStatements(
    iam,
    'github_deploy'
  );
  const secretMetadata = deployStatements.find(({ sid }) => sid === 'ReadAdminSessionSecretMetadata');
  assert.deepEqual(secretMetadata.actions, ['secretsmanager:DescribeSecret', 'secretsmanager:GetResourcePolicy']);
  assert.deepEqual(secretMetadata.resources, ['data.aws_secretsmanager_secret.admin_session.arn']);
  const researchMetadata = deployStatements.find(({ sid }) => sid === 'ReadResearchPepperSecretMetadata');
  assert.deepEqual(researchMetadata.actions, ['secretsmanager:DescribeSecret', 'secretsmanager:GetResourcePolicy']);
  assert.deepEqual(researchMetadata.resources, ['data.aws_secretsmanager_secret.research_pepper.arn']);
  const pitr = deployStatements.find(({ sid }) => sid === 'ManageChallengePointInTimeRecovery');
  assert.deepEqual(pitr.actions, ['dynamodb:UpdateContinuousBackups']);
  assert.deepEqual(pitr.resources, ['local.dynamodb_challenges_table_arn']);
  const cleanupPitr = deployStatements.find(({ sid }) => sid === 'ManageMediaCleanupPointInTimeRecovery');
  assert.deepEqual(cleanupPitr.actions, ['dynamodb:UpdateContinuousBackups']);
  assert.deepEqual(cleanupPitr.resources, ['aws_dynamodb_table.media_cleanups.arn']);
  const tables = deployStatements.find(({ sid }) => sid === 'ManageGameTables');
  assert.equal(tables.resources.filter((resource) => resource === 'aws_dynamodb_table.media_cleanups.arn').length, 1);
});

test('daily challenge storage is on-demand, recoverability is explicit, and the table is exposed as an output', async () => {
  const dynamodb = await read('infra/dynamodb.tf');
  const challengeStart = dynamodb.indexOf('resource "aws_dynamodb_table" "challenges"');
  const researchStart = dynamodb.indexOf('resource "aws_dynamodb_table" "research_integrations"');
  const challenges = dynamodb.slice(
    challengeStart,
    researchStart
  );
  assert.match(challenges, /billing_mode\s+=\s+"PAY_PER_REQUEST"/);
  assert.match(challenges, /deletion_protection_enabled\s+=\s+true/);
  assert.match(challenges, /point_in_time_recovery\s+\{\s+enabled\s+=\s+var\.dynamodb_challenges_point_in_time_recovery_enabled/s);
  assert.doesNotMatch(challenges, /\bttl\s*\{/);
  const researchIntegrations = dynamodb.slice(researchStart);
  assert.match(researchIntegrations, /ttl\s+\{\s+attribute_name\s+=\s+"expiresAt"\s+enabled\s+=\s+true/s);
  const outputs = await read('infra/outputs.tf');
  assert.match(outputs, /output "challenges_table_name"[\s\S]*?value\s+=\s+aws_dynamodb_table\.challenges\.name/);
  const variables = await read('infra/variables.tf');
  assert.match(variables, /variable "dynamodb_challenges_point_in_time_recovery_enabled"[\s\S]*?default\s+=\s+false/);
});

test('GitHub deployment role cannot change IAM roles or policies but remains a trusted code publisher', async () => {
  const iam = await read('infra/iam.tf');
  const deploy = policyStatements(
    iam,
    'github_deploy'
  );
  const actions = deploy.flatMap(({ actions }) => actions);
  for (const forbidden of [
    'iam:CreateRole',
    'iam:DeleteRole',
    'iam:DeleteRolePolicy',
    'iam:PutRolePolicy',
    'iam:UpdateAssumeRolePolicy',
    'iam:AttachRolePolicy',
    'iam:DetachRolePolicy',
    'iam:TagRole',
    'iam:UntagRole',
    'iam:CreatePolicy',
    'iam:DeletePolicy',
    'iam:CreatePolicyVersion',
    'iam:SetDefaultPolicyVersion',
    'iam:DeletePolicyVersion',
    'iam:PutRolePermissionsBoundary',
    'iam:DeleteRolePermissionsBoundary',
    'secretsmanager:GetSecretValue',
    'dynamodb:PutItem',
    'dynamodb:DeleteItem',
    'dynamodb:ConditionCheckItem',
  ]) {
    assert.ok(!actions.includes(forbidden), `unexpected GitHub deployment action ${forbidden}`);
  }

  const site = deploy.find(({ sid }) => sid === 'ManageSiteBucket');
  assert.ok(site.actions.includes('s3:PutObject'));
  assert.ok(site.actions.includes('s3:DeleteObject'));
  assert.deepEqual(site.resources, ['aws_s3_bucket.site.arn', '${aws_s3_bucket.site.arn}/*']);
  const media = deploy.find(({ sid }) => sid === 'ManageMediaBucketConfiguration');
  const map = deploy.find(({ sid }) => sid === 'ManageMapBucketConfiguration');
  for (const bucket of [media, map]) {
    assert.ok(!bucket.actions.some((action) => ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'].includes(action)), bucket.sid);
  }
  assert.deepEqual(media.resources, ['aws_s3_bucket.media.arn']);
  assert.deepEqual(map.resources, ['aws_s3_bucket.maps.arn']);

  const stateWrites = deploy.filter(({ sid }) => ['ReadAndUpdateTerraformState', 'LockTerraformState', 'TransferPrivateDeploymentBundles'].includes(sid));
  assert.deepEqual(stateWrites.map(({ sid }) => sid).sort(), ['LockTerraformState', 'ReadAndUpdateTerraformState', 'TransferPrivateDeploymentBundles']);
  assert.deepEqual(stateWrites.find(({ sid }) => sid === 'ReadAndUpdateTerraformState').resources, ['arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/terraform.tfstate']);
  assert.deepEqual(stateWrites.find(({ sid }) => sid === 'LockTerraformState').resources, ['arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/terraform.tfstate.tflock']);
  assert.deepEqual(stateWrites.find(({ sid }) => sid === 'TransferPrivateDeploymentBundles').resources, ['arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/deployments/*']);

  const passRole = deploy.find(({ sid }) => sid === 'PassLambdaExecutionRole');
  assert.deepEqual(passRole.actions, ['iam:PassRole']);
  assert.deepEqual(passRole.resources, ['aws_iam_role.lambda.arn', 'aws_iam_role.media_cleanup_lambda.arn']);
  assert.ok(actions.includes('lambda:UpdateFunctionCode'));

  const mapPublisher = policyStatements(
    iam,
    'github_map_publisher'
  );
  assert.equal(mapPublisher.length, 1);
  assert.deepEqual(mapPublisher[0].actions, ['s3:GetObject', 's3:PutObject']);
  assert.deepEqual(mapPublisher[0].resources, [
    '${aws_s3_bucket.maps.arn}/maps/tiles/*',
    '${aws_s3_bucket.maps.arn}/maps/manifests/*',
    '${aws_s3_bucket.maps.arn}/maps/active.json',
  ]);
});

test('CloudFront keeps pretty URL routing and forwards admin mutation headers uncached', async () => {
  const cloudfront = await read('infra/cloudfront.tf');
  assert.match(cloudfront, /code\s+=\s+file\("\$\{path\.module\}\/cloudfront-pretty-urls\.js"\)/);
  assert.match(cloudfront, /"X-CSRF-Token"/);
  assert.match(cloudfront, /"X-Photo-Metadata"/);
  assert.match(cloudfront, /cache_policy_id\s+=\s+aws_cloudfront_cache_policy\.api_disabled\.id/);
});
