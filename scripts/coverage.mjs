import { nodeTestFiles } from '../src/node-test-files.js';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, stripVTControlCharacters } from 'node:util';

const metrics = {
  node: ['line', 'branch', 'function'],
  bun: ['function', 'line'],
  deno: ['branch', 'function', 'line'],
};

function percent(value) {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || Number(value) > 100) {
    throw new Error(`Invalid percentage: ${value} (expected 0–100)`);
  }
  return Number(value);
}

export function parseCoverage(runtime, output) {
  let order = metrics[runtime];
  let summary;
  for (const raw of stripVTControlCharacters(output).split(/\r?\n/)) {
    const row = raw
      .replace(/^\s*[#ℹ|]?\s*/, '')
      .split('|')
      .map((s) => s.trim().toLowerCase());
    if (row[0] === 'file' && row.length > 1) {
      order = row.slice(1, metrics[runtime].length + 1).map((s) =>
        s
          .replace(/[%\s]/g, '')
          .replace(/^funcs?$/, 'function')
          .replace(/^lines$/, 'line')
      );
    }
    if (row[0] !== 'all files') {
      continue;
    }
    if (!metrics[runtime].every((name) => order.includes(name))) {
      throw new Error('Unrecognized coverage columns');
    }
    summary = Object.fromEntries(
      order.map((name, i) => [name, percent(row[i + 1]?.replace(/%$/, ''))])
    );
  }
  if (!summary) {
    throw new Error(`Missing ${runtime} coverage summary`);
  }
  return summary;
}

async function run(command, args) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => {
    stdout += data;
    process.stdout.write(data);
  });
  child.stderr.on('data', (data) => {
    stderr += data;
    process.stderr.write(data);
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} failed (${signal ?? code})`));
      }
    });
  });
  return `${stdout}\n${stderr}`;
}

async function report(runtime) {
  if (runtime === 'node') {
    return run(process.execPath, [
      '--test',
      '--experimental-test-coverage',
      ...nodeTestFiles(),
    ]);
  }
  if (runtime === 'bun') {
    return run('bun', ['test', '--coverage']);
  }
  const dir = await mkdtemp(join(tmpdir(), 'test-anywhere-coverage-'));
  try {
    await run('deno', ['test', `--coverage=${dir}`, '--allow-read']);
    return await run('deno', ['coverage', dir]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function checkCoverage(runtime) {
  try {
    const baseline = runtime === 'bun' ? 75 : 80;
    const { values } = parseArgs({
      options: {
        threshold: {
          type: 'string',
          short: 't',
          default: process.env.COVERAGE_THRESHOLD ?? String(baseline),
        },
        help: { type: 'boolean', short: 'h' },
      },
    });
    if (values.help) {
      console.log(
        `Usage: node scripts/check-${runtime}-coverage.mjs [-t, --threshold=N] [-h, --help]\nDefault: COVERAGE_THRESHOLD or ${baseline}%`
      );
      return;
    }
    const threshold = percent(values.threshold);
    const result = parseCoverage(runtime, await report(runtime));
    for (const [name, value] of Object.entries(result)) {
      console.log(`${name} coverage: ${value}% (minimum ${threshold}%)`);
      if (value < threshold) {
        process.exitCode = 1;
      }
    }
    if (process.exitCode) {
      console.error('Coverage below threshold');
    }
  } catch (error) {
    console.error(process.env.DEBUG ? error : error.message);
    process.exitCode = 1;
  }
}
