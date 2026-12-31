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
    Object.assign(env, {
      MODE: 'instant',
      BUMP_TYPE: 'patch',
      DESCRIPTION: description,
    });
    release();
    assert.ok(
      readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8').includes(description)
    );
    const current = captureVersionTree(cwd).manifest;
    const sha = git('rev-parse', 'HEAD');
    env.GITHUB_REPOSITORY = 'example/repo';
    writeFileSync(
      join(cwd, 'mock.mjs'),
      `globalThis.fetch=async url=>url.includes('npmjs.org') ? Response.json({name:'${current.name}',version:'${current.version}',dist:{integrity:'mock'},gitHead:'${sha}'}) : new Response('',{status:Number(process.env.STATUS)});`
    );
    const recover = () =>
      run(
        process.execPath,
        '--import',
        './mock.mjs',
        'scripts/check-release-needed.mjs'
      );
    env.STATUS = '403';
    assert.throws(recover, /403/);
    env.STATUS = '404';
    recover();
    assert.ok(
      readFileSync(env.GITHUB_OUTPUT, 'utf8').includes(`recover=${sha}`)
    );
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

test('the registry can lag or stage a version without a duplicate publish', async () => {
  const { ensurePublished } = await import('../../scripts/registry.mjs');
  for (const stderr of [
    '',
    'npm error E409 Cannot publish over previously staged version',
    'npm error E503',
  ]) {
    let writes = 0;
    let reads = 0;
    const result = await ensurePublished({
      read: async () => (++reads > 95 ? { version: '1.0.0' } : null),
      publish: () => ({ status: ++writes === 1 && stderr ? 1 : 0, stderr }),
      delay: async () => {},
    });
    assert.equal(result.pkg.version, '1.0.0');
    assert.equal(writes, stderr.endsWith('E503') ? 2 : 1);
  }
  await assert.rejects(
    () =>
      ensurePublished({
        read: async () => null,
        publish: () => ({ status: 0 }),
        delay: async () => {},
      }),
    /20 minutes/
  );
});

test(
  'compare new changesets with the actual base and preserve pending releases',
  { timeout: 15000 },
  (t) => {
    const cwd = sandbox(t);
    const run = (...args) =>
      execFileSync('git', args, {
        cwd,
        stdio: 'pipe',
        env: { ...process.env, HUSKY: '0' },
      });
    run('init', '-b', 'main');
    run('config', 'user.name', 'test');
    run('config', 'user.email', 'test@example.org');
    const note = `---\n'${
      captureVersionTree(cwd).manifest.name
    }': patch\n---\n\nA test change.\n`;
    const change = (path, contents) => {
      writeFileSync(join(cwd, path), contents);
      run('add', path);
      run('commit', '-m', path);
    };
    change('.changeset/pending.md', note);
    run('add', 'package.json', 'package-lock.json');
    run('commit', '-m', 'manifest');
    run('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const check = () =>
      execFileSync(process.execPath, ['scripts/validate-changeset.mjs'], {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
        env: {
          ...process.env,
          BASE_REF: 'main',
          GITHUB_EVENT_NAME: 'pull_request',
          PR_AUTHOR: 'author',
          GITHUB_OUTPUT: join(cwd, 'output'),
        },
      });
    change('README.md', 'Documents');
    assert.match(check(), /Documentation only/);
    change('code.js', 'export const x=1;');
    assert.throws(check, /Expected one new changeset, found 0/);
    change('.changeset/new.md', note.replace('patch', 'typo'));
    assert.throws(check, /Invalid changeset/);
    change('.changeset/new.md', note);
    assert.match(check(), /Running code checks/);
    change('.changeset/second.md', note);
    assert.throws(check, /found 2/);
    change('.changeset/pending.md', `${note}edit`);
    assert.throws(check, /Preserve pending/);
  }
);

test(
  'only the exact package badge marks release notes as formatted',
  { skip: process.platform === 'win32' },
  (t) => {
    const cwd = sandbox(t);
    writeFileSync(
      join(cwd, 'gh'),
      '#!/bin/sh\nif [ "$3" = "-X" ]; then cat > updated.json; else cat release.json; fi\n',
      { mode: 0o755 }
    );
    const format = (body) => {
      writeFileSync(join(cwd, 'release.json'), JSON.stringify({ body }));
      return execFileSync(
        process.execPath,
        [
          'scripts/format-release-notes.mjs',
          '--release-id',
          '1',
          '--repository',
          'example/repo',
          '--release-version',
          'v1.2.3',
        ],
        {
          cwd,
          encoding: 'utf8',
          env: {
            ...process.env,
            COMMIT_SHA: '',
            PATH: cwd + delimiter + process.env.PATH,
          },
        }
      );
    };
    format('### Patch Changes\n\n- Mention img.shields.io in documentation.');
    const { body } = JSON.parse(
      readFileSync(join(cwd, 'updated.json'), 'utf8')
    );
    assert.match(body, /badge\/npm-1\.2\.3-blue/);
    assert.match(format(body), /already formatted/);
  }
);
