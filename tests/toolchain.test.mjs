import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { checkToolchain } from '../scripts/check-toolchain.mjs';

const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const node = `v${engines.node}`;
const npm = `npm/${engines.npm} node/${node}`;

test('toolchain check accepts only the pinned Node and npm versions', () => {
  assert.equal(checkToolchain(node, npm), undefined);
  assert.match(checkToolchain('v0.0.0', npm), /Expected Node\.js .*found Node\.js v0\.0\.0/);
  assert.match(checkToolchain(node, 'npm/0.0.0'), /npm 0\.0\.0/);
  assert.match(checkToolchain(node), /npm unknown/);
});

test('toolchain check fails with actionable guidance for a mismatched npm', () => {
  const result = spawnSync(process.execPath, ['scripts/check-toolchain.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, npm_config_user_agent: 'npm/0.0.0' },
    encoding: 'utf8'
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Switch to the pinned versions in package\.json, then run npm ci/);
});
