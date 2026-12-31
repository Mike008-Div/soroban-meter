import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, tempDirWith, okFetch } from './helpers.js';

function scenarios(...names) {
  return { scenarios: names.map((name) => ({ name, transaction: name })) };
}

test('run rejects concurrency outside 1 to 8 before sending a request', async () => {
  const dir = tempDirWith({ 's.json': scenarios('a') });
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return okFetch();
  };

  for (const value of ['0', '9', '1.5', 'nope']) {
    const result = await run(['run', 's.json', '--concurrency', value], { cwd: dir, fetchImpl });
    assert.equal(result.code, 2);
  }
  assert.equal(requests, 0);
});

test('run limits concurrent requests, preserves order and continues after a failure', async () => {
  const dir = tempDirWith({ 's.json': scenarios('first', 'second', 'third', 'fourth') });
  let active = 0;
  let maximum = 0;
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const { params } = JSON.parse(init.body);
    const name = params.transaction;
    seen.push(name);
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, name === 'first' ? 20 : 5));
    active -= 1;
    if (name === 'second') return { status: 400, ok: false, text: async () => '' };
    return okFetch();
  };

  const result = await run(['run', 's.json', '--concurrency', '2', '--json'], { cwd: dir, fetchImpl });
  const report = JSON.parse(result.out);
  assert.equal(result.code, 1);
  assert.equal(maximum, 2);
  assert.deepEqual(seen.sort(), ['first', 'fourth', 'second', 'third']);
  assert.deepEqual(report.scenarios.map(({ name }) => name), ['first', 'second', 'third', 'fourth']);
  assert.equal(report.scenarios[1].ok, false);
  assert.equal(report.scenarios[2].ok, true);
  assert.equal(report.scenarios[3].ok, true);
});
