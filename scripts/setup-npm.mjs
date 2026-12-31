#!/usr/bin/env node
// Node 24 bundles npm. Verify OIDC support without fetching an untested latest CLI.
import { execFileSync } from 'node:child_process';
const version = execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim();
const [major, minor, patch] = version.split('.').map(Number);
if (
  !/^\d+\.\d+\.\d+$/.test(version) ||
  major < 11 ||
  (major === 11 && (minor < 5 || (minor === 5 && patch < 1)))
) {
  throw new Error('Install npm >=11.5.1 for trusted publishing');
}
console.log(`Using npm ${version} for trusted publishing`);
