import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const yml = readFileSync(join(root, 'packages/action/action.yml'), 'utf8').replaceAll('\r\n', '\n');

// `bash` can be the one of WSL on Windows, which does not see the same paths.
const options = { skip: process.platform === 'win32' && 'needs a POSIX bash' };

/** The script of a step in action.yml, without its indentation. */
function scriptOf(name) {
  const step = yml.slice(yml.indexOf(`- name: ${name}\n`)).split(/\n {4}- /)[0];
  return step.split('run: |\n')[1].replace(/^ {8}/gm, '');
}

/** Run a step the way GitHub does for `shell: bash`, and read what it wrote to the output file. */
function runStep(name, env, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'meter-action-'));
  for (const [to, from] of Object.entries(files)) copyFileSync(join(root, from), join(dir, to));
  writeFileSync(join(dir, 'step.sh'), scriptOf(name));
  writeFileSync(join(dir, 'output'), '');
  writeFileSync(join(dir, 'summary'), '');
  const { status, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', 'step.sh'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, METER: join(root, 'packages/cli/bin/meter.js'), RPC_URL: '', GITHUB_OUTPUT: 'output', GITHUB_STEP_SUMMARY: 'summary', ...env },
  });
  const read = (file) => readFileSync(join(dir, file), 'utf8');
  return { status, stderr, output: read('output'), summary: read('summary'), hasReport: existsSync(join(dir, 'meter-report.json')) };
}

const compare = (maxIncrease, baseline = 'base.json') => runStep(
  'Compare with baseline',
  { BASELINE: baseline, MAX_INCREASE: maxIncrease },
  { 'base.json': 'fixtures/sample-report.json', 'meter-report.json': 'fixtures/sample-report-head.json' },
);

test('action.yml declares both outputs from the steps that set them', () => {
  assert.match(yml, /^ {2}report-path:\n.*\n {4}value: \$\{\{ steps\.measure\.outputs\.report-path \}\}$/m);
  assert.match(yml, /^ {4}value: \$\{\{ steps\.compare\.outputs\.passed \|\| steps\.measure\.outputs\.passed \}\}$/m);
  assert.match(yml, /- name: Measure\n {6}id: measure\n/);
  assert.match(yml, /- name: Compare with baseline\n {6}id: compare\n/);
});

test('a comparison that passes sets passed to true', options, () => {
  const { status, output, summary } = compare('50%');
  assert.equal(status, 0);
  assert.equal(output, 'passed=true\n');
  assert.match(summary, /^## soroban-meter/);
});

test('a regression sets passed to false, writes the summary and still fails', options, () => {
  const { status, output, summary } = compare('5%');
  assert.equal(status, 1);
  assert.equal(output, 'passed=false\n');
  assert.match(summary, /regressions found/);
});

test('a comparison that cannot be made sets passed to false and keeps its exit code', options, () => {
  const { status, output } = compare('5%', 'missing.json');
  assert.equal(status, 2);
  assert.equal(output, 'passed=false\n');
});

test('when measuring fails there is no report, and passed is false only with a baseline', options, () => {
  const files = { 'broken.json': 'package-lock.json' };
  const withBaseline = runStep('Measure', { SCENARIOS: 'broken.json', BASELINE: 'base.json' }, files);
  assert.equal(withBaseline.status, 2, withBaseline.stderr);
  assert.equal(withBaseline.hasReport, false);
  assert.equal(withBaseline.output, 'passed=false\n');
  const without = runStep('Measure', { SCENARIOS: 'broken.json', BASELINE: '' }, files);
  assert.equal(without.status, 2);
  assert.equal(without.output, '');
});

test('a report with a failed scenario still gets a report-path', options, () => {
  // Nothing listens on port 1, so the scenario fails without leaving this machine.
  const { status, output } = runStep(
    'Measure',
    { SCENARIOS: 's.json', BASELINE: 'base.json', RPC_URL: 'http://127.0.0.1:1' },
    { 's.json': 'testnet-smoke.scenarios.json' },
  );
  assert.equal(status, 1);
  assert.equal(output, 'report-path=meter-report.json\npassed=false\n');
});
