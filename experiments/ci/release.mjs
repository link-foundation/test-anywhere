import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { captureVersionTree } from '../../scripts/version-lock.mjs';

function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of [
    'package.json',
    'package-lock.json',
    'CHANGELOG.md',
    '.changeset',
    'scripts',
  ]) {
    cpSync(file, join(cwd, file), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
  return cwd;
}

test(
  'both release modes keep the locked graph and resume only their own commit',
  { timeout: 30000 },
  (t) => {
    const cwd = sandbox(t);
    const env = {
      ...process.env,
      HUSKY: '0',
      GITHUB_RUN_ID: '1234',
      GITHUB_OUTPUT: join(cwd, 'output'),
    };
    const run = (...args) =>
      execFileSync(args[0], args.slice(1), {
        cwd,
        env,
        encoding: 'utf8',
        stdio: 'pipe',
      }).trim();
    const git = (...args) => run('git', ...args);
    git('init', '-b', 'main');
    git('config', 'user.name', 'test');
    git('config', 'user.email', 'test@example.org');
    git(
      'add',
      '--',
      'package.json',
      'package-lock.json',
      'CHANGELOG.md',
      '.changeset',
      'scripts'
    );
    git('commit', '-m', 'fixture');
    git('init', '--bare', '--initial-branch=main', 'remote.git');
    git('remote', 'add', 'origin', join(cwd, 'remote.git'));
    git('push', 'origin', 'main');
    const release = (...args) =>
      run(process.execPath, 'scripts/version-and-commit.mjs', ...args);
    const original = git('rev-parse', 'HEAD');
    const old = captureVersionTree(cwd).manifest.version;
    run(
      process.execPath,
      'scripts/create-manual-changeset.mjs',
      '--bump-type',
      'patch',
      '--description',
      'Manual release'
    );
    git('clean', '-f', '.changeset');
    if (
      git('ls-files', '.changeset/*.md')
        .split('\n')
        .some((f) => !f.endsWith('README.md'))
    ) {
      release('--mode', 'changeset');
      assert.notEqual(captureVersionTree(cwd).manifest.version, old);
      const bumped = git('rev-parse', 'HEAD');
      git('checkout', '--detach', original);
      release('--mode', 'changeset');
      assert.equal(git('rev-parse', 'HEAD'), bumped);
      assert.match(
        readFileSync(env.GITHUB_OUTPUT, 'utf8'),
        /already_released=true/
      );
      git('checkout', '--detach', original);
      env.GITHUB_RUN_ID = '5678';
      assert.throws(() => release('--mode', 'changeset'), /main advanced/);
      git('checkout', '--detach', bumped);
    }
    const description = 'Keep "quotes", apostrophes and $(text)';
    release(
      '--mode',
      'instant',
      '--bump-type',
      'patch',
      '--description',
      description
    );
    assert.ok(
      readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8').includes(description)
    );
    captureVersionTree(cwd);
  }
);

test(
  'a registry failure cannot become a successful publish',
  { skip: process.platform === 'win32' },
  (t) => {
    const cwd = sandbox(t);
    writeFileSync(
      join(cwd, 'registry.mjs'),
      'globalThis.fetch=()=>Promise.resolve({status:Number(process.env.STATUS),ok:false});'
    );
    writeFileSync(join(cwd, 'npm'), '#!/bin/sh\necho invoked\nexit 1\n', {
      mode: 0o755,
    });
    for (const status of ['403', '404']) {
      const result = spawnSync(
        process.execPath,
        ['--import', './registry.mjs', 'scripts/publish-to-npm.mjs'],
        {
          cwd,
          encoding: 'utf8',
          env: {
            ...process.env,
            STATUS: status,
            PATH: cwd + delimiter + process.env.PATH,
            GITHUB_OUTPUT: join(cwd, 'outputs'),
          },
        }
      );
      assert.equal(result.status, 1);
      assert.equal(result.stdout.includes('invoked'), status === '404');
      assert.doesNotMatch(result.stdout, /Verified /);
    }
  }
);
