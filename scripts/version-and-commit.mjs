#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { makeConfig } from 'lino-arguments';
import {
  assertVersionOnlyChanges,
  captureVersionTree,
} from './version-lock.mjs';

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
function checkedBase() {
  git('fetch', 'origin', 'main');
  const remote = git('rev-parse', 'origin/main');
  if (remote === head) {
    return remote;
  }
  git('merge-base', '--is-ancestor', head, remote);
  // Reuse the verified code only across documentation-only advances.
  if (
    git('diff', '--name-only', '--no-renames', head, remote)
      .split('\n')
      .every(
        (path) =>
          path.endsWith('.md') &&
          !path.startsWith('.changeset/') &&
          path !== 'CHANGELOG.md'
      )
  ) {
    return remote;
  }
  throw new Error(
    'main advanced. Run release checks on the latest main before publishing.'
  );
}

const marker = `Release run ${process.env.GITHUB_RUN_ID} from ${head}`;
git('fetch', 'origin', 'main');
const remote = git('rev-parse', 'origin/main');
if (
  process.env.GITHUB_RUN_ID &&
  git('show', '-s', '--format=%b', remote) === marker
) {
  // A retry can resume our exact version commit, never an unrelated newer main.
  if (
    git('show', '-s', '--format=%ae', remote) !==
      '41898282+github-actions[bot]@users.noreply.github.com' ||
    git('diff', '--name-only', '--no-renames', head, remote)
      .split('\n')
      .some(
        (path) => !path.endsWith('.md') && !/^package(-lock)?\.json$/.test(path)
      )
  ) {
    throw new Error('Unexpected release commit');
  }
  git('checkout', '--detach', remote);
  assertVersionOnlyChanges(before, captureVersionTree('.'));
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
  for (let attempt = 1; ; attempt++) {
    const base = checkedBase();
    git('checkout', '--detach', base);
    execFileSync(process.execPath, command, { stdio: 'inherit' });
    execFileSync(process.execPath, [
      'node_modules/prettier/bin/prettier.cjs',
      '--write',
      'CHANGELOG.md',
    ]);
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
    const files = git('diff', '--cached', '--name-only', '--no-renames').split(
      '\n'
    );
    if (
      files.some(
        (path) =>
          !/^(package(-lock)?\.json|CHANGELOG\.md|\.changeset\/[^/]+\.md)$/.test(
            path
          )
      ) ||
      git('diff', '--name-only')
    ) {
      throw new Error('Unexpected files changed during versioning');
    }
    git('commit', '-m', version, '-m', marker);
    try {
      git('push', 'origin', 'HEAD:refs/heads/main');
      break;
    } catch (error) {
      const detail = String(error.stderr);
      if (/GH006|GH013|repository rule/i.test(detail)) {
        throw new Error(
          'Allow the release bot to push version metadata in the main branch rules',
          { cause: error }
        );
      }
      if (attempt >= 3 || !/non-fast-forward|fetch first/i.test(detail)) {
        throw error;
      }
      console.log(
        `Lost push race, regenerating version on the updated base (attempt ${attempt + 1})`
      );
    }
  }
  output('version_committed', 'true');
}
output('new_version', captureVersionTree('.').manifest.version);
output('release_sha', git('rev-parse', 'HEAD'));
