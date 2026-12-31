import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  rerunUnacquired,
  classifyJobs,
} from '../../scripts/rerun-unacquired.mjs';

const evidence = (name) =>
  JSON.parse(readFileSync(`dev/log/issues/154/pulls/155/${name}.json`, 'utf8'));
const cancelled = {
  ...evidence('cancelled-job'),
  id: 163871972898,
  check_run_url:
    'https://api.github.com/repos/link-foundation/test-anywhere/check-runs/163871972898',
};
const run = {
  ...evidence('main-run'),
  id: 52930536193,
  workflow_id: 201042196,
  run_number: 146,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
};

function replay({
  jobs = [cancelled],
  attempt = 1,
  latest = [run],
  annotations = evidence('annotations'),
} = {}) {
  const posts = [];
  const request = async (method, path) => {
    if (method === 'POST') {
      posts.push(path);
      return {};
    }
    if (path.includes('/annotations?')) {
      return annotations;
    }
    if (path.includes('/jobs?')) {
      return { total_count: jobs.length, jobs };
    }
    if (path.includes('/workflows/')) {
      return { total_count: latest.length, workflow_runs: latest };
    }
    return run;
  };
  return rerunUnacquired({
    request,
    repository: 'link-foundation/test-anywhere',
    run: { ...run, run_attempt: attempt },
    log: () => {},
  }).then(() => posts);
}

test('replay only the hosted acquisition failure and its dependents', async () => {
  assert.deepEqual(await replay(), [
    '/repos/link-foundation/test-anywhere/actions/runs/52930536193/rerun-failed-jobs',
  ]);
  const gate = {
    id: 2,
    name: 'Pipeline Status',
    conclusion: 'failure',
    steps: [
      {
        name: 'Fail the run when a required job was cancelled or failed',
        conclusion: 'failure',
      },
    ],
    annotations: [{ message: 'Failing jobs: test' }],
  };
  assert.deepEqual(classifyJobs([gate]).failed, []);
  for (const scenario of [
    { annotations: [] },
    { attempt: 3 },
    { latest: [] },
    { latest: [run, { ...run, id: 1, run_number: run.run_number + 1 }] },
    {
      jobs: [
        cancelled,
        {
          id: 2,
          conclusion: 'failure',
          name: 'tests',
          steps: [{ conclusion: 'failure' }],
        },
      ],
    },
    { jobs: [{ ...cancelled, runner_id: 1 }] },
    { jobs: [{ ...cancelled, steps: [{ name: 'checkout' }] }] },
  ]) {
    assert.deepEqual(await replay(scenario), []);
  }
});
