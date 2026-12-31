#!/usr/bin/env node

/**
 * Format GitHub release notes using the format-release-notes.mjs script
 * Usage: node scripts/format-github-release.mjs --release-version <version> --repository <repository> --commit-sha <commit_sha>
 *   release-version: Version number (e.g., 1.0.0)
 *   repository: GitHub repository (e.g., owner/repo)
 *   commit_sha: Commit SHA for PR detection
 *
 */

import { execFileSync } from 'node:child_process';
import { makeConfig } from 'lino-arguments';

// Parse CLI arguments using lino-arguments
// Note: Using --release-version instead of --version to avoid conflict with yargs' built-in --version flag
const config = makeConfig({
  yargs: ({ yargs, getenv }) =>
    yargs
      .option('release-version', {
        type: 'string',
        default: getenv('VERSION', ''),
        describe: 'Version number (e.g., 1.0.0)',
      })
      .option('repository', {
        type: 'string',
        default: getenv('REPOSITORY', ''),
        describe: 'GitHub repository (e.g., owner/repo)',
      })
      .option('commit-sha', {
        type: 'string',
        default: getenv('COMMIT_SHA', ''),
        describe: 'Commit SHA for PR detection',
      }),
});

const { releaseVersion: version, repository, commitSha } = config;

if (!version || !repository || !commitSha) {
  console.error('Error: Missing required arguments');
  console.error(
    'Usage: node scripts/format-github-release.mjs --release-version <version> --repository <repository> --commit-sha <commit_sha>'
  );
  process.exit(1);
}

const tag = `v${version}`;

const releaseId = execFileSync(
  'gh',
  ['api', `repos/${repository}/releases/tags/${tag}`, '--jq', '.id'],
  { encoding: 'utf8' }
).trim();
if (!/^\d+$/.test(releaseId)) {
  throw new Error('Missing GitHub release ID');
}
execFileSync(
  process.execPath,
  [
    'scripts/format-release-notes.mjs',
    '--release-id',
    releaseId,
    '--release-version',
    tag,
    '--repository',
    repository,
    '--commit-sha',
    commitSha,
  ],
  { stdio: 'inherit' }
);
