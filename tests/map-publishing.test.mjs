import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

test('map generation is manual and does not receive AWS OIDC permissions', async () => {
  const workflow = await read('.github/workflows/publish-maps.yml');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /publish:\s+description: "Publish after validation/);
  const generationJob = workflow.slice(workflow.indexOf('\n  generate:\n'), workflow.indexOf('\n  publish:\n'));
  assert.match(generationJob, /permissions:\s+contents: read/);
  assert.doesNotMatch(generationJob, /id-token:|configure-aws-credentials|aws s3/);
  assert.match(generationJob, /retention-days: 1/);
  assert.match(workflow, /publish:\s+name: Publish validated map\s+if: \$\{\{ inputs\.publish/);
  assert.match(workflow, /environment: map-publishing/);
  assert.match(workflow, /publish:[\s\S]*?id-token: write/);
  assert.match(workflow, /rollback:[\s\S]*?id-token: write/);
  assert.match(workflow, /--if-none-match '\*'/);
  assert.doesNotMatch(workflow, /--content-encoding|gzip|brotli/i);
  for (const reference of workflow.matchAll(/\buses:\s+([^\s]+)/g)) {
    assert.match(reference[1], /@[0-9a-f]{40}$/);
  }
});

test('frontend deployment and its role cannot publish or delete map objects', async () => {
  const deployment = await read('.github/workflows/deploy.yml');
  assert.match(deployment, /aws s3 sync \.output\/static\/public "s3:\/\/\$\(terraform -chdir=infra output -raw site_bucket_name\)" --delete/);
  assert.doesNotMatch(deployment, /maps_bucket_name|s3:\/\/[^"\s]*-maps/);

  const iam = await read('infra/iam.tf');
  const mapInfrastructurePolicy = iam.slice(
    iam.indexOf('sid = "ManageMapBucketConfiguration"'),
    iam.indexOf('sid       = "AccessTerraformState"')
  );
  assert.doesNotMatch(mapInfrastructurePolicy, /s3:(?:GetObject|PutObject|DeleteObject)/);
  const publisherPolicy = iam.slice(
    iam.indexOf('data "aws_iam_policy_document" "github_map_publisher"'),
    iam.indexOf('resource "aws_iam_role_policy" "github_map_publisher"')
  );
  assert.match(publisherPolicy, /s3:GetObject/);
  assert.match(publisherPolicy, /s3:PutObject/);
  assert.match(publisherPolicy, /maps\/tiles\/\*/);
  assert.match(publisherPolicy, /maps\/manifests\/\*/);
  assert.match(publisherPolicy, /maps\/active\.json/);
  assert.doesNotMatch(publisherPolicy, /s3:DeleteObject/);

  const cloudfront = await read('infra/cloudfront.tf');
  assert.match(cloudfront, /origin_id\s+= "private-maps-s3"/);
  assert.match(cloudfront, /path_pattern\s+= "\/maps\/tiles\/\*"/);
  assert.match(cloudfront, /enable_accept_encoding_gzip\s+= false/);
  assert.match(cloudfront, /viewer_protocol_policy\s+= "https-only"/);
  const s3 = await read('infra/s3.tf');
  assert.match(s3, /aws_s3_bucket_public_access_block" "maps"/);
  assert.match(s3, /allowed_headers\s+= \["Range"\]/);
  assert.match(s3, /"Content-Range"/);
});

test('local PowerShell publishing is dry-run by default and requires two version confirmations', async () => {
  const publisher = await read('tools/cartography/publish-existing.ps1');
  assert.match(publisher, /prepare-release\.mjs/);
  assert.match(publisher, /verify-archive\.mjs/);
  assert.match(publisher, /verify-range\.mjs/);
  assert.match(publisher, /if \(-not \$Publish\)[\s\S]*?No AWS commands were run/);
  assert.match(publisher, /--profile', \$Profile/);
  assert.match(publisher, /Type PUBLISH \$Version/);
  assert.match(publisher, /Type ACTIVATE \$Version/);
  assert.match(publisher, /'--if-none-match', '\*'/);
  assert.match(publisher, /'--if-match', \$currentPointer\.ETag/);
  assert.match(publisher, /Refusing to overwrite existing immutable object/);
  assert.ok(publisher.indexOf('PUBLISH $Version') < publisher.indexOf("'s3api', 'put-object'"));
  assert.ok(publisher.indexOf('ACTIVATE $Version') < publisher.lastIndexOf("'s3api', 'put-object'"));
});

test('GitHub workflow remains available alongside the local publisher', async () => {
  const workflow = await read('.github/workflows/publish-maps.yml');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /name: Publish validated map/);
});
