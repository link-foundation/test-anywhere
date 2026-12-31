// An interrupted version push can leave either publication missing. Only
// recover an identifiable version commit, never publish today's tree as it.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { captureVersionTree } from './version-lock.mjs';
import { registryVersion } from './registry.mjs';
import { githubApi } from './github-api.mjs';

const { manifest } = captureVersionTree('.');
const {
  GITHUB_REPOSITORY: repo,
  GH_TOKEN: token,
  GITHUB_OUTPUT: output,
} = process.env;
const request = githubApi({ token });
const pkg = await registryVersion(manifest);
const tag = `v${manifest.version}`;
let release;
try {
  release = await request('GET', `/repos/${repo}/releases/tags/${tag}`);
  if (!release.id || release.tag_name !== tag || release.draft) {
    throw new Error('Unexpected GitHub release state');
  }
} catch (error) {
  if (error.status !== 404) {
    throw error;
  }
}
if (pkg && release) {
  console.log(`${tag} confirmed on npm and GitHub`);
} else {
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).trim();
  const sha = git(
    'log',
    '--first-parent',
    '-1',
    '--format=%H',
    '-S',
    `"version": "${manifest.version}"`,
    '--',
    'package.json'
  );
  if (
    !/^[a-f0-9]{40}$/.test(sha) ||
    git('show', '-s', '--format=%s', sha) !== manifest.version ||
    !/^(41898282\+)?github-actions\[bot\]@users\.noreply\.github\.com$/.test(
      git('show', '-s', '--format=%ae', sha)
    ) ||
    (pkg?.gitHead && pkg.gitHead !== sha)
  ) {
    throw new Error(`Cannot verify the release commit for ${tag}`);
  }
  console.log(
    `Recovering ${tag} at ${sha} (npm ${!!pkg}, GitHub ${!!release})`
  );
  appendFileSync(output, `recover=${sha}\n`);
}
