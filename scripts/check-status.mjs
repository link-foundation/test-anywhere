// The retry workflow recognizes only the aggregate failure annotation below.
const jobs = JSON.parse(process.env.NEEDS_JSON);
const { GITHUB_EVENT_NAME: event, RELEASE_MODE: mode } = process.env;
const pr = event === 'pull_request';
const required = ['quality'];
const code = jobs.quality.outputs.code === 'true';
const full = !pr || process.env.PR_ACTION === 'ready_for_review';
if (code || full) {
  required.push('test');
}
if (full) {
  required.push('legacy-deno', 'coverage', 'codeql');
}
if (
  mode === 'instant' ||
  (event === 'push' &&
    (jobs.quality.outputs.pending === 'true' || jobs.quality.outputs.recover))
) {
  required.push('release');
}
if (mode === 'changeset-pr') {
  required.push('changeset-pr');
}
const failed = Object.keys(jobs).filter(
  (name) => !['success', 'skipped'].includes(jobs[name].result)
);
// A later synchronize run can replace only these two read-only jobs.
// An unreadable head, a ready run or any real failure still fails the gate.
const { RUN_HEAD, CURRENT_HEAD } = process.env;
const superseded =
  pr &&
  process.env.PR_ACTION === 'synchronize' &&
  [RUN_HEAD, CURRENT_HEAD].every((sha) => /^[a-f0-9]{40}$/.test(sha)) &&
  RUN_HEAD !== CURRENT_HEAD &&
  failed.length > 0 &&
  failed.every(
    (name) =>
      ['quality', 'test'].includes(name) && jobs[name].result === 'cancelled'
  );
if (superseded) {
  console.log(
    `PR moved from ${RUN_HEAD} to ${CURRENT_HEAD}. Replaced checks: ${failed.join(', ')}`
  );
} else if (failed.length) {
  console.error(`::error::Failing jobs: ${failed.join(', ')}`);
  process.exitCode = 1;
} else {
  for (const key of ['code', 'pending']) {
    if (!['true', 'false'].includes(jobs.quality.outputs[key])) {
      throw new Error(`Missing ${key} decision`);
    }
  }
  for (const name of required) {
    if (jobs[name]?.result !== 'success') {
      throw new Error(`Required job ${name} did not succeed`);
    }
  }
  console.log(`Required jobs passed: ${required.join(', ')}`);
}
