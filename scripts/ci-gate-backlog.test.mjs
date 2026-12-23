import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sampleBacklog, cachedBacklog } from './ci-gate-backlog.mjs';

const now = Date.parse('2026-10-29T02:00:00Z');
const labels = ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac', 'ci-kit-mac-solo', 'ci-kit-mac-ec2'];
const runner = { id: 6951, name: 'ci-kit-mac-ec2', status: 'online', busy: false, labels: labels.map((name) => ({ name })) };
const job = (id, labels, status = 'queued') => ({ id, labels, status, conclusion: null, runner_name: '' });
function apiFixture({ jobs = {}, runs = {}, runners = [runner] } = {}) {
  const calls = [];
  return { calls, api: (path) => {
    calls.push(path);
    if (path.includes('/runners?')) return { total_count: runners.length, runners };
    const repo = path.split('/')[2];
    if (path.includes('/jobs?')) return { total_count: (jobs[repo] || []).length, jobs: jobs[repo] || [] };
    return { total_count: path.includes('status=in_progress') ? (runs[repo] || []).length : 0, workflow_runs: path.includes('status=in_progress') ? runs[repo] || [] : [] };
  } };
}
test('counts account-wide hosted jobs but only jobs the MAWS EC2 runner can take in its own queue', async () => {
  const { api, calls } = apiFixture({
    runs: { MAWS: [{ id: 1 }], cua: [{ id: 2 }], doperpowers: [{ id: 3 }], 'ci-kit': [{ id: 4 }], 'manim-master': [{ id: 5 }] },
    jobs: { MAWS: [job(1, ['macos-26']), job(2, ['macos-26'], 'in_progress'), job(3, ['self-hosted', 'macOS', 'ARM64']), job(4, ['ci-kit-mac-solo']), job(5, ['ci-kit-mac-home']), job(6, ['ci-kit-mac-shared']), job(7, ['ubuntu-24.04']), job(8, ['macos-26'], 'completed')],
      cua: [job(9, ['macos-14'])], doperpowers: [job(10, ['macos-latest'])], 'ci-kit': [job(11, ['macos-26'])], 'manim-master': [job(12, ['macos-26'])] },
  });
  assert.deepEqual(await sampleBacklog({ api, now: () => now }), { v: 2, at: new Date(now).toISOString(), hostedQueued: 5, hostedRunning: 1, ec2: 'idle', ec2Queued: 2, mini: 'offline', miniQueued: 1, miniRunning: 0, miniHost: 'held', miniVm: 'held', lanesAt: null, partial: [] });
  assert.equal(calls.length, 17);
});
test('60-second atomic cache shares success and failures, expires, and does not duplicate an in-flight count', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-backlog-'));
  const cache = join(dir, 'sample.json');
  let clock = now;
  let calls = 0;
  let release;
  const sample = { v: 1, at: new Date(now).toISOString(), hostedQueued: 5, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [] };
  const collect = async () => { calls++; return sample; };
  try {
    assert.deepEqual(await cachedBacklog({ cache, collect, now: () => clock }), sample);
    assert.deepEqual(await cachedBacklog({ cache, collect, now: () => clock }), sample);
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(readFileSync(cache, 'utf8')).sample, sample);
    clock += 61_000;
    const pending = cachedBacklog({ cache, now: () => clock, collect: async () => { calls++; await new Promise((r) => { release = r; }); return { ...sample, at: new Date(clock).toISOString() }; } });
    assert.equal(await cachedBacklog({ cache, collect, now: () => clock }), null);
    release();
    await pending;
    assert.equal(calls, 2);
    clock += 61_000;
    assert.equal(await cachedBacklog({ cache, now: () => clock, collect: async () => { calls++; throw new Error('timeout'); } }), null);
    assert.equal(await cachedBacklog({ cache, collect, now: () => clock }), null);
    assert.equal(calls, 3);
    clock += 61_000;
    writeFileSync(cache, 'corrupt');
    assert.deepEqual(await cachedBacklog({ cache, collect: async () => ({ ...sample, at: new Date(clock).toISOString() }), now: () => clock }), { ...sample, at: new Date(clock).toISOString() });
    // A crashed sampler cannot prevent recovery forever.
    mkdirSync(`${cache}.lock`);
    writeFileSync(`${cache}.lock/at`, String(clock - 120_000));
    clock += 61_000;
    assert.deepEqual(await cachedBacklog({ cache, collect: async () => ({ ...sample, at: new Date(clock).toISOString() }), now: () => clock }), { ...sample, at: new Date(clock).toISOString() });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('pagination counts all compatible jobs and deduplicates a run seen across status transitions', async () => {
  const calls = [];
  const result = await sampleBacklog({ now: () => now, api: (path) => {
    calls.push(path);
    if (path.includes('/runners?')) return { total_count: 2, runners: [runner, miniRunner] };
    if (!path.includes('/MAWS/')) return { total_count: 0, workflow_runs: [] };
    if (path.includes('/jobs?')) return { total_count: 101, jobs: path.includes('page=2') ? [job(101, ['ci-kit-mac-solo'])] : Array.from({ length: 100 }, (_, i) => job(i + 1, ['SELF-HOSTED', 'MACOS', 'arm64'])) };
    return { total_count: 1, workflow_runs: [{ id: 1 }] };
  } });
  assert.equal(result.ec2Queued, 101);
  assert.equal(result.miniQueued, 101);
  assert.equal(calls.filter((path) => path.includes('/jobs?')).length, 2);
});

test('every MAWS page, including a short final page, must match the count before overflow can be advised', async () => {
  for (const endpoint of ['/runners?', '/runs?status=queued', '/runs?status=in_progress', '/jobs?']) {
    const fixture = apiFixture({ runs: { MAWS: [{ id: 1 }] } });
    await assert.rejects(sampleBacklog({ now: () => now, api: (path) => {
      const data = fixture.api(path);
      if (path.includes('/MAWS/') && path.includes(endpoint)) return { ...data, total_count: 4 };
      return data;
    } }), /incomplete/, endpoint);
  }
  // The second jobs page is the final one, but still owes the one remaining row.
  await assert.rejects(sampleBacklog({ now: () => now, api: (path) => {
    if (path.includes('/runners?')) return { total_count: 1, runners: [runner] };
    if (path.includes('/jobs?')) return { total_count: 101, jobs: path.includes('page=2') ? [] : Array.from({ length: 100 }, (_, i) => job(i + 1, ['ci-kit-mac-solo'])) };
    return { total_count: 1, workflow_runs: [{ id: 1 }] };
  } }), /incomplete/);
});

test('MAWS is counted first and in full even when omitted or repeated in the quota list', async () => {
  for (const list of ['neworg/other', 'neworg/other, neworg/MAWS neworg/MAWS']) {
    const fixture = apiFixture({ runs: { MAWS: [{ id: 1 }] }, jobs: { MAWS: [job(1, ['ci-kit-mac-solo'])] } });
    const result = await sampleBacklog({ ...fixture, now: () => now, maxCalls: 5, env: { REPO: 'neworg/MAWS', HOSTED_MAC_REPOS: list } });
    assert.equal(result.ec2Queued, 1);
    assert.deepEqual(result.partial, ['neworg/other']);
    await assert.rejects(sampleBacklog({ ...fixture, maxCalls: 1, env: { REPO: 'neworg/MAWS', HOSTED_MAC_REPOS: list } }), /cap/);
  }
});

const miniRunner = { ...runner, name: 'ci-kit-mac-mini', labels: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac', 'ci-kit-mac-solo', 'ci-kit-mac-home'].map((name) => ({ name })) };
test('mini queues include compatible host, solo and ephemeral guest requests, and running jobs by runner name', async () => {
  const result = await sampleBacklog({ ...apiFixture({ runners: [miniRunner], runs: { MAWS: [{ id: 1 }], cua: [{ id: 2 }] }, jobs: {
    MAWS: [job(1, ['SELF-HOSTED', 'MACOS', 'arm64', 'ci-kit-mac-home']), job(2, ['ci-kit-mac-solo']), job(3, ['ci-kit-mac-vm']), job(4, ['ci-kit-mac-vm-trial']),
      { ...job(5, ['ci-kit-mac-solo'], 'in_progress'), runner_name: 'ci-kit-mac-mini-maws-vm-job-123' },
      { ...job(6, ['ci-kit-mac'], 'in_progress'), runner_name: 'ci-kit-mac-mini' },
      { ...job(7, ['ci-kit-mac-solo'], 'in_progress'), runner_name: 'ci-kit-mac-ec2' },
      job(8, ['ci-kit-mac-shared']), job(9, []), job(10, ['ci-kit-mac-home'], 'completed'), job(11, ['macos-26'])],
    cua: [job(12, ['ci-kit-mac-solo']), { ...job(13, ['ci-kit-mac-vm'], 'in_progress'), runner_name: 'ci-kit-mac-mini-maws-vm-job-456' }],
  } }), now: () => now });
  assert.deepEqual(result, { v: 2, at: new Date(now).toISOString(), hostedQueued: 1, hostedRunning: 0, ec2: 'offline', ec2Queued: 0, mini: 'idle', miniQueued: 4, miniRunning: 2, miniHost: 'held', miniVm: 'held', lanesAt: null, partial: [] });
});

test('published mini lane availability fails closed independently of runner and hosted sampling', async () => {
  const free = { v: 1, at: new Date(now).toISOString(), host: 'free', vm: 'free', why: '' };
  const cases = [[{ value: JSON.stringify(free) }, 'free', 'free'],
    [{ value: JSON.stringify({ ...free, at: '2026-10-29T02:00:00Z' }) }, 'free', 'free'],
    [{ value: JSON.stringify({ ...free, host: 'held' }) }, 'held', 'free'],
    [{ value: JSON.stringify({ ...free, vm: 'held' }) }, 'free', 'held'],
    [{}, 'held', 'held'], [{ value: 'garbage' }, 'held', 'held'], [new Error('404'), 'held', 'held'],
    ...[{ v: 2 }, { at: new Date(now - 300_001).toISOString() }, { at: new Date(now + 1).toISOString() }, { at: 'bad' }, { host: 'idle' }, { vm: null }].map((patch) => [{ value: JSON.stringify({ ...free, ...patch }) }, 'held', 'held'])];
  for (const [response, miniHost, miniVm] of cases) {
    const fixture = apiFixture({ runners: [miniRunner], runs: { MAWS: [{ id: 1 }] }, jobs: { MAWS: [job(1, ['macos-26'])] } });
    let reads = 0;
    const result = await sampleBacklog({ now: () => now, api: (path) => {
      if (path === 'repos/SSFSKIM/MAWS/actions/variables/MAC_MINI_LANES') { reads++; if (response instanceof Error) throw response; return response; }
      return fixture.api(path);
    } });
    assert.equal(reads, 1);
    assert.equal(result.miniHost, miniHost);
    assert.equal(result.miniVm, miniVm);
    assert.equal(result.hostedQueued, 1);
    assert.equal(result.mini, 'idle');
  }
});
