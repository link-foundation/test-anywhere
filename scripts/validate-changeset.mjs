#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { parse } from 'yaml';
import { captureVersionTree } from './version-lock.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const pending = readdirSync('.changeset')
  .filter((name) => name.endsWith('.md') && name !== 'README.md')
  .map((name) => `.changeset/${name}`);
const { manifest } = captureVersionTree('.');
const base = process.env.BASE_REF;
const isPR = process.env.GITHUB_EVENT_NAME === 'pull_request';
if (isPR && !base) {
  throw new Error('Missing PR comparison base');
}
let code = true;
let added = pending;
if (base) {
  const sha = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    `refs/remotes/origin/${base}^{commit}`
  ).trim();
  const before = JSON.parse(git('show', `${sha}:package.json`));
  if (manifest.version !== before.version) {
    throw new Error('Use a changeset instead of editing package versions');
  }
  const files = git('diff', '--no-renames', '--name-only', '-z', sha, 'HEAD')
    .split('\0')
    .filter(Boolean);
  if (process.env.CI_SCRIPTS_DEBUG === '1') {
    console.log(JSON.stringify({ sha, files }));
  }
  code = files.some(
    (file) =>
      !file.startsWith('dev/log/') &&
      !file.endsWith('.md') &&
      !file.startsWith('experiments/') &&
      !file.startsWith('data/') &&
      !file.endsWith('.gitkeep')
  );
  const changed = files.filter((file) =>
    /^\.changeset\/(?!README\.md$)[^/]+\.md$/.test(file)
  );
  const additions = git(
    'diff',
    '--no-renames',
    '--diff-filter=A',
    '--name-only',
    '-z',
    sha,
    'HEAD'
  ).split('\0');
  added = changed.filter((file) => additions.includes(file));
  if (changed.length !== added.length) {
    throw new Error('Preserve pending changesets from the base branch');
  }
  if (!files.length) {
    throw new Error('PR comparison returned no changes');
  }
}
if (
  (base &&
    (added.length > 1 ||
      (code &&
        !added.length &&
        process.env.PR_AUTHOR !== 'dependabot[bot]'))) ||
  (!base && !process.env.GITHUB_EVENT_NAME && !added.length)
) {
  throw new Error(
    `Expected one new changeset, found ${added.length}. Run npm run changeset.`
  );
}
for (const file of pending) {
  const match = readFileSync(file, 'utf8')
    .replaceAll('\r\n', '\n')
    .match(/^---\n([\s\S]*?)\n---\n([\s\S]+)$/);
  const metadata = match && parse(match[1]);
  if (
    !metadata ||
    Object.keys(metadata).length !== 1 ||
    !['major', 'minor', 'patch'].includes(metadata[manifest.name]) ||
    !match[2].trim()
  ) {
    throw new Error(
      `Invalid changeset ${JSON.stringify(file)}. Specify one package, bump and description.`
    );
  }
}
console.log(
  `Validated ${pending.length} pending changesets. ${code ? 'Running code checks.' : 'Documentation only.'}`
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `code=${code}\npending=${pending.length > 0}\n`
  );
}
