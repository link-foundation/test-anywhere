#!/usr/bin/env node

/**
 * Create GitHub Release from CHANGELOG.md
 * Usage: node scripts/create-github-release.mjs --release-version <version> --repository <repository>
 *   release-version: Version number (e.g., 1.0.0)
 *   repository: GitHub repository (e.g., owner/repo)
 *
 */

import { githubApi } from './github-api.mjs';
import { readFileSync } from 'fs';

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
      }),
});

const { releaseVersion: version, repository } = config;

if (!version || !repository) {
  console.error('Error: Missing required arguments');
  console.error(
    'Usage: node scripts/create-github-release.mjs --release-version <version> --repository <repository>'
  );
  process.exit(1);
}

const tag = `v${version}`;

console.log(`Creating GitHub release for ${tag}...`);

try {
  // Read CHANGELOG.md
  const changelog = readFileSync('./CHANGELOG.md', 'utf8');

  const releaseNotes = changelog
    .split(/^## /m)
    .find((entry) => entry.split(/\r?\n/)[0].trim() === version)
    ?.slice(version.length)
    .trim();
  if (!releaseNotes) {
    throw new Error(`Missing changelog entry for ${version}`);
  }
  const target = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const request = githubApi({
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
  });
  let existing;
  try {
    existing = await request(
      'GET',
      `/repos/${repository}/releases/tags/${tag}`
    );
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
  }
  if (existing) {
    if (
      existing.draft ||
      execFileSync('git', ['rev-parse', `refs/tags/${tag}^{commit}`], {
        encoding: 'utf8',
      }).trim() !== target
    ) {
      throw new Error('Existing release targets another commit');
    }
    console.log(`Release ${tag} already exists`);
  } else {
    await request('POST', `/repos/${repository}/releases`, {
      tag_name: tag,
      target_commitish: target,
      name: version,
      body: releaseNotes,
    });
    console.log(`Created GitHub release ${tag}`);
  }
} catch (error) {
  console.error('Error creating release:', error.message);
  process.exit(1);
}
