#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { makeConfig } from 'lino-arguments';
import { captureVersionTree } from './version-lock.mjs';

const { mode, bumpType, description } = makeConfig({
  yargs: ({ yargs, getenv }) =>
    yargs
      .strict()
      .option('mode', {
        type: 'string',
        choices: ['instant', 'changeset'],
        default: getenv('MODE', 'changeset'),
      })
      .option('bump-type', { type: 'string', default: getenv('BUMP_TYPE', '') })
      .option('description', {
        type: 'string',
        default: getenv('DESCRIPTION', ''),
      }),
});
if (mode === 'instant' && !['major', 'minor', 'patch'].includes(bumpType)) {
  throw new Error(
    'An instant release requires --bump-type major, minor or patch'
  );
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}
function output(key, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

const head = git('rev-parse', 'HEAD');
const before = captureVersionTree('.');
git('fetch', 'origin', 'main');
const remote = git('rev-parse', 'origin/main');
const marker = `Release run ${process.env.GITHUB_RUN_ID} from ${head}`;
if (remote !== head) {
  // A retry can resume our exact version commit, never an unrelated newer main.
  if (
    !process.env.GITHUB_RUN_ID ||
    git('show', '-s', '--format=%P', remote) !== head ||
    git('show', '-s', '--format=%b', remote) !== marker ||
    git('show', '-s', '--format=%ae', remote) !==
      '41898282+github-actions[bot]@users.noreply.github.com' ||
    git('diff', '--name-only', head, remote)
      .split('\n')
      .some(
        (path) =>
          !/^((package(-lock)?\.json|CHANGELOG\.md)|\.changeset\/[^/]+\.md)$/.test(
            path
          )
      )
  ) {
    throw new Error(
      'main advanced. Run release checks on the latest main before publishing.'
    );
  }
  git('checkout', '--detach', remote);
  output('already_released', 'true');
} else {
  const command =
    mode === 'instant'
      ? [
          'scripts/instant-version-bump.mjs',
          '--bump-type',
          bumpType,
          `--description=${description}`,
        ]
      : ['scripts/changeset-version.mjs'];
  execFileSync(process.execPath, command, { stdio: 'inherit' });
  const version = captureVersionTree('.').manifest.version;
  if (version === before.manifest.version) {
    throw new Error('Version did not change');
  }
  git('config', 'user.name', 'github-actions[bot]');
  git(
    'config',
    'user.email',
    '41898282+github-actions[bot]@users.noreply.github.com'
  );
  git(
    'add',
    '--',
    'package.json',
    'package-lock.json',
    'CHANGELOG.md',
    '.changeset'
  );
  git('commit', '-m', version, '-m', marker);
  git('push', 'origin', 'HEAD:refs/heads/main');
  output('version_committed', 'true');
}
output('new_version', captureVersionTree('.').manifest.version);
output('release_sha', git('rev-parse', 'HEAD'));
