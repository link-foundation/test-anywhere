#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z'], {
  encoding: 'utf8',
}).split('\0');
let checked = 0;
for (const file of files) {
  if (
    !/\.(?:[cm]?[jt]sx?|sh|ya?ml|md)$/.test(file) &&
    !file.startsWith('.husky/')
  ) {
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const limit = file.endsWith('.md') ? 2500 : 1000;
  const lines = text.split('\n').length - Number(text.endsWith('\n'));
  checked++;
  if (lines > limit) {
    console.error(`${JSON.stringify(file)}: ${lines} lines (limit ${limit})`);
    process.exitCode = 1;
  }
}
if (!checked) {
  throw new Error('No tracked files to check');
}
const readme = readFileSync('README.md', 'utf8');
for (const heading of ['Installation', 'Usage', 'API Reference']) {
  if (!readme.split(/\r?\n/).includes(`## ${heading}`)) {
    throw new Error(`README.md needs a ${heading} section`);
  }
}
console.log(`Checked ${checked} tracked files and README headings`);
