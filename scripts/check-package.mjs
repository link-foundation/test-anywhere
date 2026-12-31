import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { captureVersionTree } from './version-lock.mjs';

const { manifest } = captureVersionTree('.');
const cwd = mkdtempSync(join(tmpdir(), 'pack-'));
try {
  const [pack] = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        '--json',
        '--ignore-scripts',
        '--pack-destination',
        cwd,
        ...(process.argv.includes('--registry')
          ? [`${manifest.name}@${manifest.version}`, '--prefer-online']
          : []),
      ],
      { encoding: 'utf8' }
    )
  );
  assert.equal(pack.version, manifest.version);
  assert.ok(
    pack.size > 0 && pack.size < 10 * 1024 * 1024,
    'Package must be smaller than 10 MiB'
  );
  for (const path of [
    manifest.main,
    manifest.types,
    ...Object.values(manifest.bin),
  ]) {
    assert.ok(
      pack.files.some((file) => file.path === path.replace(/^\.\//, '')),
      `Missing ${path}`
    );
  }
  execFileSync(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--prefix',
      cwd,
      join(cwd, pack.filename),
    ],
    { cwd }
  );
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {test, expect} from 'test-anywhere'; test('package',()=>expect(1).toBe(1));",
    ],
    { cwd, stdio: 'inherit' }
  );
  const version = execFileSync(
    process.execPath,
    [
      join(cwd, 'node_modules', manifest.name, manifest.bin['test-anywhere']),
      '--version',
    ],
    { cwd, encoding: 'utf8' }
  );
  assert.ok(version.includes(manifest.version));
  console.log(`Verified ${pack.filename} (${pack.size} bytes)`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
