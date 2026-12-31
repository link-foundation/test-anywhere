#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

import { makeConfig } from 'lino-arguments';
import { captureVersionTree } from './version-lock.mjs';
import { ensurePublished, registryVersion } from './registry.mjs';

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
const { existing, pkg } = await ensurePublished({
  read: () => registryVersion({ name, version }),
  publish: () => {
    const result = spawnSync(
      'npm',
      ['publish', '--access', 'public', '--provenance', '--ignore-scripts'],
      { encoding: 'utf8', stdio: ['ignore', 'inherit', 'pipe'] }
    );
    if (result.stderr) {
      process.stderr.write(result.stderr);
    }
    return result;
  },
});
if (
  pkg.gitHead &&
  pkg.gitHead !==
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
) {
  throw new Error('Published package targets another commit');
}
execFileSync(process.execPath, ['scripts/check-package.mjs', '--registry'], {
  stdio: 'inherit',
});
console.log(`Verified ${name}@${version} on the public registry`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `published=true\npublished_version=${version}\nalready_published=${existing}\n`
  );
}
