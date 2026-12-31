import { parseCoverage } from '../../scripts/coverage.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';

// Replay the native table at main run 52930536193 lines 1929–1934.
const deno =
  '| File | Branch % | Function % | Line % |\n| \x1b[32mAll files\x1b[0m | 90.8 | 90.0 | \x1b[32m90.7\x1b[0m |';
test(
  'Deno enforces the coloured aggregate and rejects missing reports',
  { skip: process.platform === 'win32' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'coverage-fixture-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
      join(dir, 'deno'),
      '#!/bin/sh\nif [ "$1" = coverage ]; then printf "%s\\n" "$REPORT"; fi\n',
      { mode: 0o755 }
    );
    const run = (report, threshold) =>
      spawnSync(
        process.execPath,
        ['scripts/check-deno-coverage.mjs', `--threshold=${threshold}`],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: dir + delimiter + process.env.PATH,
            REPORT: report,
          },
        }
      );
    assert.equal(run(deno, 91).status, 1);
    assert.equal(run(deno, 90).status, 0);
    assert.equal(run('progress 100%', 80).status, 1);
    assert.equal(run(deno, '80oops').status, 1);
  }
);

test('uses named metrics, including reordered Deno columns and both Node reporters', () => {
  assert.deepEqual(parseCoverage('deno', deno), {
    branch: 90.8,
    function: 90,
    line: 90.7,
  });
  assert.deepEqual(
    parseCoverage(
      'deno',
      'File | Branch % | Line % | Function %\nAll files | 99 | 44 | 88'
    ),
    { branch: 99, line: 44, function: 88 }
  );
  for (const marker of ['#', 'ℹ']) {
    assert.deepEqual(
      parseCoverage('node', `${marker} all files | 80 | 50 | 90 |`),
      { line: 80, branch: 50, function: 90 }
    );
  }
  assert.deepEqual(parseCoverage('bun', 'All files | 62 | 96 |'), {
    line: 96,
    function: 62,
  });
  for (const runtime of ['node', 'bun', 'deno']) {
    for (const bad of [
      '',
      '100%',
      'All files | 100 |',
      'All files | 101 | 88 | 88',
    ]) {
      assert.throws(() => parseCoverage(runtime, bad));
    }
  }
});
