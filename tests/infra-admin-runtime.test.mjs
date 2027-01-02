import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

test('production plan and apply use the same persistent research ingress setting', async () => {
  const workflow = await read('.github/workflows/deploy.yml');
  const plan = workflow.match(/^  plan:\n([\s\S]*?)(?=^  apply:\n)/m)?.[1];
  const apply = workflow.match(/^  apply:\n([\s\S]*)/m)?.[1];
  assert.ok(plan && apply);
  const setting = "TF_VAR_research_trusted_lambda_ingress_enabled: ${{ vars.RESEARCH_TRUSTED_LAMBDA_INGRESS_ENABLED || 'false' }}";
  for (const job of [plan, apply]) {
    assert.match(job, /^    environment: production$/m);
    assert.equal(job.split(setting).length - 1, 1);
  }
  assert.match(plan, /research_ingress_enabled: \$\{\{ steps\.research_ingress\.outputs\.enabled \}\}/);
  assert.match(apply, /PLANNED_RESEARCH_INGRESS_ENABLED: \$\{\{ needs\.plan\.outputs\.research_ingress_enabled \}\}/);
  assert.match(plan, /terraform -chdir=infra plan -input=false -out=\.\.\/\.deploy\/tfplan/);
  assert.match(apply, /terraform -chdir=infra apply -input=false \.\.\/\.deploy\/tfplan/);
  const planCheck = plan.match(/- name: Check production configuration\n        id: research_ingress\n        run: \|\n((?: {10}.*\n)+)/)?.[1];
  const applyCheck = apply.match(/- name: Verify research ingress configuration matches plan\n        run: \|\n((?: {10}.*\n)+)/)?.[1];
  assert.ok(planCheck && applyCheck);
  assert.match(planCheck, /echo "enabled=\$TF_VAR_research_trusted_lambda_ingress_enabled" >> "\$GITHUB_OUTPUT"/);
  assert.ok(apply.indexOf(applyCheck) < apply.indexOf('terraform -chdir=infra apply'));
  const run = (script, value, planned = value) => spawnSync('bash', ['-e', '-c', script], {
    env: {
      PATH: process.env.PATH,
      GITHUB_OUTPUT: '/dev/null',
      TF_STATE_BUCKET: 'test',
      TF_VAR_github_oidc_provider_arn: 'test',
      TF_VAR_budget_alert_email: 'test',
      TF_VAR_research_trusted_lambda_ingress_enabled: value,
      PLANNED_RESEARCH_INGRESS_ENABLED: planned,
    },
  }).status;
  for (const value of ['false', 'true']) {
    assert.equal(run(planCheck, value), 0);
    assert.equal(run(applyCheck, value), 0);
  }
  for (const value of ['', 'TRUE', 'invalid', 'true\nfalse']) assert.notEqual(run(planCheck, value), 0);
  assert.notEqual(run(applyCheck, 'false', 'true'), 0);
  assert.notEqual(run(applyCheck, 'true', 'false'), 0);
});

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

test('checked-in Lambda ingress and identity policies do not grant direct invocation', async () => {
  const files = (await readdir(path.join(ROOT, 'infra'))).filter((file) => file.endsWith('.tf'));
  const source = (await Promise.all(files.map((file) => read(`infra/${file}`)))).join('\n');
  assert.doesNotMatch(source, /^\s*module\s+"/m, 'modules require a fresh ingress review');
  assert.doesNotMatch(source, /^\s*resource\s+"aws_lambda_function_url"/m);
  assert.doesNotMatch(source, /\bnot_actions\s*=|\b(?:override_policy_documents|source_json|override_json)\s*=/);
  assert.doesNotMatch(source, /^\s*data\s+"aws_iam_policy"/m, 'external IAM policies require review');

  const resources = [...source.matchAll(/^resource "(aws_iam_[^"]+)" "([^"]+)" \{/gm)]
    .map(([, type, name]) => `${type}.${name}`).sort();
  assert.deepEqual(resources, [
    'aws_iam_policy.github_deploy',
    'aws_iam_policy.github_deploy_policy_read',
    'aws_iam_policy.lambda_runtime_boundary',
    'aws_iam_role.github_deploy',
    'aws_iam_role.github_map_publisher',
    'aws_iam_role.lambda',
    'aws_iam_role.media_cleanup_lambda',
    'aws_iam_role_policy.github_map_publisher',
    'aws_iam_role_policy.lambda_runtime',
    'aws_iam_role_policy.media_cleanup_lambda_runtime',
    'aws_iam_role_policy_attachment.github_deploy',
    'aws_iam_role_policy_attachment.github_deploy_policy_read',
  ].sort());
  const resourceBody = (type, name) => {
    const match = source.match(new RegExp(`^resource "${type}" "${name}" \\{\\n([\\s\\S]*?)^\\}`, 'm'));
    assert.ok(match, `missing ${type}.${name}`);
    return match[1];
  };
  for (const [type, name, reference] of [
    ['aws_iam_policy', 'lambda_runtime_boundary', 'data.aws_iam_policy_document.lambda_runtime.json'],
    ['aws_iam_policy', 'github_deploy', 'data.aws_iam_policy_document.github_deploy_managed[each.key].json'],
    ['aws_iam_policy', 'github_deploy_policy_read', 'data.aws_iam_policy_document.github_deploy_policy_read.json'],
    ['aws_iam_role_policy', 'lambda_runtime', 'data.aws_iam_policy_document.lambda_runtime.json'],
    ['aws_iam_role_policy', 'media_cleanup_lambda_runtime', 'data.aws_iam_policy_document.media_cleanup_lambda_runtime.json'],
    ['aws_iam_role_policy', 'github_map_publisher', 'data.aws_iam_policy_document.github_map_publisher.json'],
  ]) {
    const assignments = [...resourceBody(type, name).matchAll(/^\s*policy\s*=\s*(.+)$/gm)];
    assert.deepEqual(assignments.map(([, value]) => value.trim()), [reference]);
  }
  for (const [name, reference] of [
    ['github_deploy', 'aws_iam_policy.github_deploy[each.key].arn'],
    ['github_deploy_policy_read', 'aws_iam_policy.github_deploy_policy_read.arn'],
  ]) {
    const assignments = [...resourceBody('aws_iam_role_policy_attachment', name).matchAll(/^\s*policy_arn\s*=\s*(.+)$/gm)];
    assert.deepEqual(assignments.map(([, value]) => value.trim()), [reference]);
  }
  assert.doesNotMatch(source, /\b(?:managed_policy_arns|inline_policy)\s*(?:=|\{)/, 'role policy additions require review');

  const documents = [...source.matchAll(/^data "aws_iam_policy_document" "([^"]+)" \{/gm)]
    .map(([, name]) => name).sort();
  assert.deepEqual(documents, [
    'github_assume_role', 'github_deploy', 'github_deploy_managed',
    'github_deploy_policy_read', 'github_map_publisher', 'github_map_publisher_assume_role',
    'lambda_assume_role', 'lambda_runtime', 'maps_read', 'media_cleanup_lambda_runtime',
    'media_read', 'nitro_invocation', 'site_read',
  ].sort());
  const iam = await read('infra/iam.tf');
  assert.equal((source.match(/\bsource_policy_documents\s*=/g) ?? []).length, 1);
  const managed = iam.match(/^data "aws_iam_policy_document" "github_deploy_managed" \{\n([\s\S]*?)^\}/m);
  assert.ok(managed);
  assert.equal(managed[1].replace(/\s/g, ''), `
    for_each = local.github_deploy_policy_groups
    source_policy_documents = [jsonencode({
      Version = "2012-10-17"
      Statement = [
        for statement in jsondecode(data.aws_iam_policy_document.github_deploy.json).Statement :
        statement if contains(each.value, statement.Sid)
      ]
    })]
  `.replace(/\s/g, ''));

  const targets = ['lambda:InvokeFunction', 'lambda:InvokeFunctionUrl', 'lambda:InvokeAsync'];
  const identityPolicySource = source.replace(
    /^data "aws_iam_policy_document" "nitro_invocation" \{\n[\s\S]*?^\}/m,
    ''
  );
  const actionLists = [...identityPolicySource.matchAll(/\bactions\s*=\s*\[([\s\S]*?)\]/g)];
  assert.ok(actionLists.length > 0);
  for (const [, list] of actionLists) {
    const actions = [...list.matchAll(/"([^"]+)"/g)].map(([, action]) => action);
    assert.ok(actions.length && !list.replace(/"[^"]+"/g, '').replace(/[\s,]/g, ''), 'actions must be literal strings');
    for (const action of actions) {
      assert.ok(!action.includes('${'), `dynamic action requires review: ${action}`);
      const pattern = new RegExp(`^${action.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
      assert.ok(!targets.some((target) => pattern.test(target)), `identity policy permits invocation: ${action}`);
    }
  }

  const permissions = [...source.matchAll(/^resource "aws_lambda_permission" "([^"]+)" \{\n([\s\S]*?)^\}/gm)];
  assert.deepEqual(permissions.map(([, name]) => name).sort(), ['allow_media_cleanup_schedule']);
  const invocationPolicy = source.match(/^resource "aws_lambda_resource_policy" "api" \{\n([\s\S]*?)^\}/m);
  assert.ok(invocationPolicy, 'Nitro invocation access must use a complete resource policy');
  assert.match(invocationPolicy[1], /^\s*resource_arn\s*=\s*aws_lambda_function\.nitro\.arn\s*$/m);
  assert.match(invocationPolicy[1], /^\s*prevent_destroy\s*=\s*true\s*$/m);
  const nitroPermissionDocument = policyStatements(source, 'nitro_invocation');
  assert.deepEqual(nitroPermissionDocument.map(({ sid }) => sid).sort(), [
    'AllowApprovedHttpApi',
    'DenyNonHttpApiInvocationPrincipals',
    'DenyUnapprovedHttpApiSources',
  ].sort());
  const cleanup = permissions.find(([, name]) => name === 'allow_media_cleanup_schedule')[2];
  assert.match(cleanup, /^\s*function_name\s*=\s*aws_lambda_function\.media_cleanup\.function_name\s*$/m);
});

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
  assert.match(lambda, /NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS\s*=\s*var\.research_trusted_lambda_ingress_enabled \? "aws-api-gateway" : "disabled"/);
  assert.match(variables, /variable "research_trusted_lambda_ingress_enabled" \{\s+description\s+=\s+"[^"]+"\s+type\s+=\s+bool\s+default\s+=\s+false/s);
  assert.match(tfvars, /research_trusted_lambda_ingress_enabled\s+=\s+false/);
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
