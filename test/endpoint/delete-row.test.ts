// Through the real offer, rank check, service and machine ledger, over a scratch profile.
import { existsSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { registerIndexHandlers } from '../../src/services/index/register';
import { registerSessionServiceHandlers } from '../../src/services/sessions/service-register';
import { sessionIdFor, summary } from '../support/index-fixture';
import { SessionHarness } from '../support/session-harness';
import { act, done, makeOrg, openRemote, startEndpoint, stopAll, until, waitFor, type Fixture, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const harnesses: SessionHarness[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(async () => {
  await stopAll(started);
  for (const h of harnesses.splice(0)) h.dispose();
});

async function machine(owners: string[]) {
  const f = await startEndpoint(org, started);
  const h = await new SessionHarness().start();
  harnesses.push(h);
  registerIndexHandlers(h.index, f.spine.bus as never);
  registerSessionServiceHandlers(h.service, { register: f.spine.bus.register, intercept: () => () => {} } as never, 'index');
  const engine = sessionIdFor(0xde1);
  const transcript = h.writeTranscript(h.work, engine);
  const appSessionId = h.index.sessions.upsertFromSummary(summary({ sessionId: engine, directory: h.work, transcriptPath: transcript })).record.appId;
  f.records.set({ lane: 'B', session: engine, owners, shares: [] }, appSessionId);
  const preview = async (r: Remote) => {
    const id = 'check';
    const from = r.inbox.length;
    await r.channel.send({ t: 'call', id, name: 'session.deletions.preview', input: { appSessionId } });
    return waitFor(r, (m) => m.t === 'result' && m.id === id, 'the delete preview', from);
  };
  const args = { appSessionId, stopIfLive: false, shown: { conversation: engine, launch: null } };
  const remove = (r: Remote, input: Record<string, unknown> = args) => r.device.action({ machine: f.ref, action: 'session.delete', args: input });
  return { f, h, appSessionId, transcript, preview, args, remove };
}

describe('Delete conversation from another machine', () => {
  it('takes both ownerships for the preview and the delete', async () => {
    const { f, h, preview, remove } = await machine([org.B]);
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    expect((await preview(a)).error).toMatchObject({ code: 'grade' });
    expect(await act(a, remove(a))).toBe('grade');
    expect((await preview(b)).error).toMatchObject({ code: 'owners-only' });
    expect(await act(b, remove(b))).toBe('owners-only');
    expect(f.spine.claimed).toHaveLength(0);
    expect(h.trashed).toEqual([]);
  });

  it('takes only a pinned press, and answers after the row has gone without returning its private paths', async () => {
    const { f, h, appSessionId, transcript, preview, args, remove } = await machine([org.A]);
    const a = await openRemote(f, org.a1, org.A);
    expect(await preview(a)).toMatchObject({ ok: true, output: { transcript, shown: args.shown } });
    expect(await act(a, remove(a, { appSessionId, stopIfLive: false }))).toBe('malformed');
    const request = remove(a);
    const query = async (r: Remote) => {
      const from = r.inbox.length;
      await r.channel.send({ t: 'query', opId: request.opId, opCreated: request.opCreated, executor: 'machine' });
      return waitFor(r, (m) => m.t === 'queried' && m.opId === request.opId, 'the delete receipt', from);
    };
    const b = await openRemote(f, org.b1, org.B);
    // Between the commit and the ledger receiving its result, the target row no longer exists.
    const run = f.spine.handlers.get('session.delete')!;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    f.spine.handlers.set('session.delete', async (...args) => {
      const answer = await run(...args);
      await gate;
      return answer;
    });
    try {
      expect(await act(a, request)).toBe('ok');
      await until(() => h.index.sessions.get(appSessionId) === null, 'the delete committed');
      expect(existsSync(transcript)).toBe(false);
      expect(await query(b)).toMatchObject({ state: 'refused' });
      const pending = await query(a);
      expect(pending).toMatchObject({ state: 'in-progress' });
      expect(pending).not.toHaveProperty('outcome');
    } finally {
      finish();
    }
    expect(await done(a, request)).toMatchObject({ state: 'done', result: { status: 'deleted' } });
    expect(await query(a)).toMatchObject({ state: 'done', outcome: { state: 'done', result: { status: 'deleted', trashed: [] } } });
    expect(await query(b)).toMatchObject({ state: 'refused' });
    expect(h.trashed).toEqual([transcript]);
  });
});
