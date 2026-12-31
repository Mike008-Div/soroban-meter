import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, tempDirWith, okFetch } from './helpers.js';

const scenarios = { scenarios: [{ name: 'a', transaction: 'AAAA' }] };

test('run rejects invalid network options before sending a request', async () => {
  const dir = tempDirWith({ 's.json': scenarios });
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return okFetch();
  };

  for (const [option, value] of [['--timeout', '0'], ['--timeout', '1.5'], ['--retries', '-1'], ['--retries', 'nope']]) {
    const result = await run(['run', 's.json', option, value], { cwd: dir, fetchImpl });
    assert.equal(result.code, 2);
  }
  assert.equal(requests, 0);
});

test('run passes retries and timeout to the RPC client', async () => {
  const dir = tempDirWith({ 's.json': scenarios });
  let requests = 0;
  const fetchImpl = async (_url, init) => {
    requests += 1;
    assert.equal(init.signal.aborted, false);
    if (requests === 1) return { status: 503, ok: false, text: async () => '' };
    return okFetch();
  };
  const result = await run(['run', 's.json', '--timeout', '7', '--retries', '1'], { cwd: dir, fetchImpl });
  assert.equal(result.code, 0);
  assert.equal(requests, 2);
});

test('capacity rejects invalid network options before sending a request', async () => {
  const dir = tempDirWith({
    'c.json': { capacity: [{ name: 'a', to: 1, build: [process.execPath, '-e', "process.stdout.write('AAAA')", '{size}'] }] },
  });
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return okFetch();
  };
  const result = await run(['capacity', 'c.json', '--retries', '-1'], { cwd: dir, fetchImpl });
  assert.equal(result.code, 2);
  assert.equal(requests, 0);
});
