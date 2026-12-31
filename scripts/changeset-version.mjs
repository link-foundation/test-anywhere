#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { captureVersionTree, syncVersionLock } from './version-lock.mjs';

const before = captureVersionTree('.');
execFileSync(
  process.execPath,
  ['node_modules/@changesets/cli/bin.js', 'version'],
  { stdio: 'inherit' }
);
syncVersionLock('.', before);
