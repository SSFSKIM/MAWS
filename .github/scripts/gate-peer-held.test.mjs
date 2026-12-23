import assert from 'node:assert/strict';
import test from 'node:test';
import { peerHeldBy } from './gate-peer-held.mjs';

const peer = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const message = (gates = 'unit', extra = '') => `Gates: ${gates}\nPeer: ${peer}\nPeer-Wire: 3.0\nWire: 3.1\n${extra}`;
const scripts = { 'e2e:cross-build': 'test', 'e2e:library-live': 'test' };
const env = { EVENT: 'push', GITHUB_RUN_ID: '100', GITHUB_REPOSITORY: 'owner/repo', PEER_E2E: 'cross-build', LIVE_E2E: 'library-live' };
const event = { head_commit: { tree_id: tree, message: message() } };
const run = (id = 90, changes = {}) => ({ id, event: 'push', head_branch: `ci/test-${id}`, head_commit: { tree_id: tree, message: message() }, ...changes });
const job = (name, status, conclusion = null) => ({ name, status, conclusion });
const queued = [job('plan', 'completed', 'success'), job('e2e:cross-build', 'queued')];

async function check({ runs = [run()], jobs = queued, ...options } = {}) {
  const paths = [];
  const warnings = [];
  const result = await peerHeldBy({
    env, scripts, event, now: new Date('2026-10-28T04:00:00Z'),
    api: async (path) => {
      paths.push(path);
      if (path.includes('/workflows/')) return { workflow_runs: runs };
      return { jobs: typeof jobs === 'function' ? jobs(path) : jobs };
    },
    warn: (warning) => warnings.push(warning), ...options,
  });
  return { result, paths, warnings };
}

test('the lowest lower run id wins, independent of API order and equal creation times', async () => {
  assert.equal((await check({ runs: [run(110), run(95), run(80), run(100)] })).result, '80 queued');
});

test('another tree, another peer, the current run and higher ids cannot hold the check', async () => {
  for (const candidate of [run(100), run(101), run(90, { head_commit: { ...event.head_commit, tree_id: 'c'.repeat(40) } }), run(90, { head_commit: { tree_id: tree, message: message().replace(peer, 'd'.repeat(40)) } })]) {
    const { result, paths } = await check({ runs: [candidate] });
    assert.equal(result, '');
    assert.equal(paths.length, 1);
  }
});

test('a peer job under way or green holds the check, one that ended any other way does not', async () => {
  for (const [status, conclusion, held] of [['queued', null, '90 queued'], ['completed', 'success', '90 succeeded'], ['completed', 'failure', ''], ['completed', 'cancelled', '']]) {
    const { result } = await check({ jobs: [job('plan', 'completed', 'success'), job('e2e:cross-build', status, conclusion)] });
    assert.equal(result, held, `${status} ${conclusion}`);
  }
});

test('a plan not finished holds the check before the peer job exists; a finished plan without it does not', async () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'completed']) {
    const { result } = await check({ jobs: [job('plan', status, status === 'completed' ? 'success' : null)] });
    assert.equal(result, status === 'completed' ? '' : `90 plan ${status}`);
  }
  assert.equal((await check({ jobs: [] })).result, '');
});

test('static-only, live and affected candidates do not hold a peer check', async () => {
  for (const text of [message('static'), message('e2e:library-live', 'Live: yes'), message('unit', 'Selection: affected\nAffected-Count: 0')]) {
    const { result, paths } = await check({ runs: [run(90, { head_commit: { tree_id: tree, message: text } })] });
    assert.equal(result, '');
    assert.equal(paths.length, 1);
  }
});

test('API and malformed response failures fail open with a warning', async () => {
  for (const api of [async () => { throw new Error('HTTP 403'); }, async () => ({ workflow_runs: null }), async () => ({ workflow_runs: [run(90, { head_commit: null })] }), async (path) => path.includes('/workflows/') ? { workflow_runs: [run()] } : { jobs: [job('plan', 'completed', 'success'), { name: 'e2e:cross-build' }] }]) {
    const { result, warnings } = await check({ api });
    assert.equal(result, '');
    assert.equal(warnings.length, 1);
  }
  const { result, warnings } = await check({ event: { head_commit: { tree_id: tree, message: message().replace('3.1', 'bad') } } });
  assert.equal(result, '');
  assert.equal(warnings.length, 1);
});
