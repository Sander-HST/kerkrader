import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export function checkToolchain(nodeVersion, userAgent = '') {
  const npmVersion = /^npm\/(\S+)/.exec(userAgent)?.[1];
  if (nodeVersion !== `v${engines.node}` || npmVersion !== engines.npm) {
    return `Expected Node.js ${engines.node} and npm ${engines.npm}; found Node.js ${nodeVersion} and npm ${npmVersion || 'unknown'}. Switch to the pinned versions in package.json, then run npm ci.`;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const error = checkToolchain(process.version, process.env.npm_config_user_agent);
  if (error) {
    console.error(error);
    process.exitCode = 1;
  } else {
    console.log(`Using Node.js ${engines.node} and npm ${engines.npm}.`);
  }
}
