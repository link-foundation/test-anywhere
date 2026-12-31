import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const workflows = Object.fromEntries(
  readdirSync('.github/workflows').map((file) => [
    file,
    parse(readFileSync(`.github/workflows/${file}`, 'utf8')),
  ])
);
const release = workflows['release.yml'];
const gate = release.jobs['pipeline-status'];

test('every release job reaches the terminal gate, all workflows have bounded jobs', () => {
  assert.deepEqual(
    [...gate.needs].sort(),
    Object.keys(release.jobs)
      .filter((name) => name !== 'pipeline-status')
      .sort()
  );
  for (const workflow of Object.values(workflows)) {
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    for (const job of Object.values(workflow.jobs)) {
      assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 30);
      for (const step of job.steps) {
        if (step.uses?.startsWith('actions/checkout@')) {
          assert.equal(
            step.with['persist-credentials'],
            job === release.jobs.release
          );
        }
        assert.doesNotMatch(
          step.run || '',
          /\$\{\{[^}]*(?:inputs\.|head_ref|event\.pull_request)/
        );
      }
    }
  }
  assert.equal(
    release.on.workflow_dispatch.inputs.release_mode.default,
    'checks'
  );
  assert.ok(release.on.pull_request.types.includes('ready_for_review'));
  const retry = workflows['rerun-unacquired.yml'];
  assert.ok(retry.on.workflow_run.workflows.includes(release.name));
  assert.equal(retry.jobs.rerun.steps[0].with.ref, undefined);
  assert.equal(retry.jobs.rerun.permissions.actions, 'write');
});

function status(event, action, overrides = {}, mode = '', currentHead = '') {
  const needs = Object.fromEntries(
    gate.needs.map((name) => [
      name,
      {
        result:
          overrides[name] ??
          (['quality', 'test'].includes(name) ? 'success' : 'skipped'),
      },
    ])
  );
  needs.quality.outputs = { code: 'true', pending: 'true' };
  return spawnSync(process.execPath, ['scripts/check-status.mjs'], {
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: event,
      PR_ACTION: action,
      RUN_HEAD: 'a'.repeat(40),
      CURRENT_HEAD: currentHead,
      RELEASE_MODE: mode,
      NEEDS_JSON: JSON.stringify(needs),
    },
    encoding: 'utf8',
  });
}

test('no green status for cancelled, failed or silently skipped required jobs', () => {
  const full = {
    'legacy-deno': 'success',
    coverage: 'success',
    codeql: 'success',
  };
  assert.equal(status('pull_request', 'synchronize').status, 0);
  assert.equal(status('pull_request', 'ready_for_review').status, 1);
  assert.equal(status('pull_request', 'ready_for_review', full).status, 0);
  assert.equal(status('workflow_dispatch', '', full, 'checks').status, 0);
  assert.equal(status('workflow_dispatch', '', full, 'instant').status, 1);
  assert.equal(status('push', '', full).status, 1);
  assert.equal(status('push', '', { ...full, release: 'success' }).status, 0);
  for (const result of ['cancelled', 'failure', 'skipped']) {
    assert.equal(
      status('pull_request', 'synchronize', { test: result }).status,
      1
    );
  }
});

test('superseded PR synchronization can cancel only replaceable jobs', () => {
  const stale = (jobs, action = 'synchronize', head = 'b'.repeat(40)) =>
    status('pull_request', action, jobs, '', head).status;
  assert.equal(stale({ quality: 'cancelled', test: 'skipped' }), 0);
  assert.equal(stale({ test: 'cancelled' }), 0);
  assert.equal(stale({ test: 'cancelled' }, 'synchronize', 'a'.repeat(40)), 1);
  assert.equal(stale({ test: 'cancelled' }, 'synchronize', 'unknown'), 1);
  assert.equal(stale({ test: 'cancelled' }, 'ready_for_review'), 1);
  assert.equal(stale({ test: 'failure' }), 1);
  assert.equal(stale({ coverage: 'cancelled' }), 1);
  assert.equal(stale({ quality: 'failure', test: 'cancelled' }), 1);
});
