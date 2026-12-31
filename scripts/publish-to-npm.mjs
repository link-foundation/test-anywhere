#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeConfig } from 'lino-arguments';
import { captureVersionTree } from './version-lock.mjs';
import { retryRead, HttpError } from './github-api.mjs';

const { shouldPull } = makeConfig({
  yargs: ({ yargs, getenv }) =>
    yargs.strict().option('should-pull', {
      type: 'boolean',
      default: getenv('SHOULD_PULL', false),
    }),
});
if (shouldPull) {
  execFileSync('git', ['fetch', 'origin', 'main']);
  // Never silently publish a tree different from the one we checked.
  execFileSync('git', [
    'diff',
    '--exit-code',
    '--quiet',
    'HEAD',
    'origin/main',
  ]);
}
const {
  manifest: { name, version },
} = captureVersionTree('.');
function published() {
  return retryRead(async () => {
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (response.status === 404) {
      return false;
    }
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText);
    }
    const pkg = await response.json();
    if (pkg.name !== name || pkg.version !== version || !pkg.dist?.integrity) {
      throw new Error('Unexpected npm registry metadata');
    }
    return true;
  });
}
const existing = await published();
if (!existing) {
  execFileSync('npm', ['publish', '--access', 'public', '--provenance'], {
    stdio: 'inherit',
  });
  for (let attempt = 1; !(await published()); attempt++) {
    if (attempt >= 10) {
      throw new Error(`Registry did not confirm ${name}@${version}`);
    }
    await sleep(5000);
  }
}
console.log(`Verified ${name}@${version} on the public registry`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `published=true\npublished_version=${version}\nalready_published=${existing}\n`
  );
}
