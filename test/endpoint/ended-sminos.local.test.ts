// MAWS_SMINOS_TREE=<doperpowers checkout>/sminos pnpm vitest run test/endpoint/ended-sminos.local.test.ts
// The gate has no sminos. The endpoint and its links here are real; only the
// engine host is stood in for. No user sessions or daemon are involved.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { makeOrg, openRemote, startEndpoint, stopAll, until, waitFor, type Fixture } from './sub-harness';

const tree = process.env.MAWS_SMINOS_TREE;
it.skipIf(!tree)('an ended history page under two fresh disk reads with 300 sminos threads', async () => {
  const org = await makeOrg();
  const started: Fixture[] = [];
  const f = await startEndpoint(org, started);
  const root = f.services.machine.profileDir;
  const child = spawn('python3', ['-I', '-B', join(__dirname, 'ownership-sminos.py'), org.A, org.B], {
    cwd: root,
    env: { HOME: join(root, 'home'), SMINOS_HOME: join(root, 'sminos'), SMINOS_TREE: tree, MAWS_USER_DATA: root, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', SMINOS_DERIVE_EVERY: '0' },
  });
  let error = '';
  child.stderr.on('data', data => { error += String(data); });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    const first = await lines.next();
    if (first.done) throw Error(error);
    const cases = JSON.parse(first.value) as Record<string, string>;
    await until(() => f.endpoint.rl10.members.linked(), 'restated');
    if (f.endpoint.rl10.sminosCapabilities()?.includes('ownerships')) {
      const batch = await f.endpoint.rl10.ownerships(Object.values(cases));
      expect(batch?.held.size).toBe(Object.keys(cases).length);
      for (const id of Object.values(cases)) {
        const single = await f.endpoint.rl10.ownership(id);
        expect(batch?.held.get(id)?.statement).toEqual(single?.statement);
      }
    }
    const remote = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.light-opening'] });
    const content = 'the first prompt '.repeat(4400);
    f.host.reads.set('history.window', input => {
      const conversation = (input as { of: { conversation: string } }).of.conversation;
      return {
        is: 'window', conversation, branch: 'b', before: null, after: 'next', end: true, session: { is: 'ended', at: '2026-12-01T00:00:00Z', title: 'First' },
        events: [{ kind: 'user.message', id: 'i', at: '2026-12-01T00:00:00Z', seq: null, sessionId: conversation, agentId: null,
          parentToolUseId: null, messageUuid: 'm', content, origin: null, isReplay: false, isSynthetic: false, bash: null }],
      };
    });
    const times: number[] = [];
    const ask = f.endpoint.rl10.ownership.bind(f.endpoint.rl10);
    f.endpoint.rl10.ownership = async (session, afterPacking) => {
      const start = performance.now();
      const answer = await ask(session, afterPacking);
      times.push(performance.now() - start);
      return answer;
    };
    for (const [id, conversation] of Object.entries(cases)) {
      const input = { of: { conversation }, from: { end: true }, maxBytes: 131072 };
      await remote.channel.send({ t: 'call', id, name: 'history.window', input });
      const result = await waitFor(remote, m => m.t === 'result' && m.id === id, id);
      if (['terminal','app','missing','never'].includes(id)) expect(result.output, id).toMatchObject({ is: 'window', session: { is: 'ended' }, events: [{ content }] });
      else expect(result.output, id).toEqual({ is: 'unavailable' });
    }
    expect(times).toHaveLength(Object.keys(cases).length + 4);
    const seconds = times.slice(0, 8).filter((_, i) => i % 2 === 1);
    process.stdout.write(`second ownership read after packing (300 thread files, local RL10 round trip, ms): ${seconds.join(', ')}\n`);
  } finally {
    await f.endpoint.stop();
    const [code] = await closed;
    await stopAll(started);
    expect(code, error).toBe(0);
  }
}, 30000);
