import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { nodeTestFiles } from '../../src/node-test-files.js';

test(
  'run nested Node tests without treating directories as modules',
  { timeout: 15000 },
  (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'tests with spaces '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const folder = join(cwd, 'tests', 'suite');
    mkdirSync(folder, { recursive: true });
    assert.throws(() => nodeTestFiles([folder]), /No Node test files/);
    const file = join(folder, 'sample.test.cjs');
    writeFileSync(file, "require('node:test')('discovered',()=>{});");
    writeFileSync(
      join(folder, 'helper.js'),
      "throw Error('unexpected helper');"
    );
    assert.deepEqual(nodeTestFiles([join(cwd, 'tests')]), [file]);
    assert.deepEqual(nodeTestFiles([file]), [file]);
    const env = { ...process.env, PATH: dirname(process.execPath) };
    delete env.NODE_TEST_CONTEXT;
    for (const entry of [
      'scripts/run-node-tests.mjs',
      'bin/test-anywhere.js',
    ]) {
      const stdout = execFileSync(process.execPath, [resolve(entry)], {
        cwd,
        env,
        encoding: 'utf8',
      });
      assert.match(stdout, /discovered/);
    }
  }
);
