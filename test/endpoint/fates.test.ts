// What became of a session's messages, from another machine (RW10 G7; docs/doperpowers/specs/2026-12-30-rw10-g7-message-
// fate-design.md, "What the sender may be told"): `session.fates` answers the session's owner alone, for an app session
// and a terminal session alike, on a machine that takes nothing from others too; and the session's `checkout` feed
// follows them for its owner alone, telling `session.fatesChanged` to nobody who may only view, converse or approve.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { evs, laneAMember, makeOrg, openRemote, sleep, sminos, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';
import type { ClientRef } from '@shared/ipc/client';
import { successor } from './org-fixtures';

const APP = 'app-1'; // an app session, and the engine session it runs
const APP_ENGINE = 'eng-app-1';
const TERM = 'app-term'; // the id the machine's index keeps the terminal session's record under
const TERM_ENGINE = 'la-1';
const FATES = 'rl2.fates';
const GRADES = ['list', 'view', 'converse', 'approve'] as const;

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => void (org = await makeOrg()));
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const code = (m: Msg) => (m.ok === true ? 'ok' : (m.error as { code: string }).code);
async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
async function feed(r: Remote, sub: string, id: string, credit = 4 * 1024 * 1024): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'checkout', session: { lane: 'B', id }, cursor: null, credit });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to feed ${sub}`, from);
}
const told = (r: Remote, sub: string) => evs(r, sub).map((e) => e.body as { name: string; payload: unknown }).filter((body) => body.name === 'session.fatesChanged').map((body) => body.payload);
const message = (step: string) => ({ id: 'm:11', project: 'atlas', ref: '0c0f3f0e:11', at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'planner', step }] });

type World = { f: Fixture; follows: Array<{ appSessionId: string; on: boolean; client: ClientRef }>; reads: string[]; share(share: Record<string, unknown>): void };
/** The machine: an app session and a terminal session, each the machine owners' (A's), shared with B as `share` says. */
async function world(share: Record<string, unknown> = {}): Promise<World> {
  const f = await startEndpoint(org, started);
  f.spine.set(APP, APP_ENGINE, { appId: APP, directory: '/work', additionalDirectories: [], worktree: null });
  f.spine.set(TERM, TERM_ENGINE, { appId: TERM, directory: '/work', additionalDirectories: [], worktree: null });
  f.spine.handle('git.worktree.list', () => {
    throw new Error('not a git repository');
  });
  const w: World = { f, follows: [], reads: [], share: () => {} };
  f.spine.handle('session.fates', (input: unknown) => {
    const { appSessionId } = input as { appSessionId: string };
    w.reads.push(appSessionId);
    return { session: appSessionId === APP ? APP_ENGINE : TERM_ENGINE, messages: [message('left')] };
  });
  f.spine.handle('session.fates.follow', (input: unknown, { client }: { client: ClientRef }) => void w.follows.push({ ...(input as { appSessionId: string; on: boolean }), client }));
  const s = await sminos(f, [laneAMember({ session: TERM_ENGINE, cwd: '/work', ...share })]);
  let rev = 1;
  f.records.set({ lane: 'B', session: APP_ENGINE, owners: ['@machine'], ...share }, APP);
  w.share = (next) => {
    f.records.set({ lane: 'B', session: APP_ENGINE, owners: ['@machine'], ...next }, APP);
    s.send({ t: 'member', ...laneAMember({ session: TERM_ENGINE, cwd: '/work', policyRev: ++rev, ...next }) });
  };
  return w;
}
const shared = (grade: (typeof GRADES)[number]) => ({ access: 'private' as const, shares: [{ member: org.B, grade }], policyRev: 1 });
const open = (f: Fixture, who: 'A' | 'B', capabilities = [FATES]) => (who === 'A' ? openRemote(f, org.a1, org.A, { capabilities }) : openRemote(f, org.b1, org.B, { capabilities }));

describe('the read of what became of a session’s messages', () => {
  it('is the owner’s, of an app session and of a terminal session, on a machine that takes nothing from others too', async () => {
    const { f } = await world();
    const a = await open(f, 'A');
    for (const readOnly of [false, true]) {
      f.endpoint.policy.set({ read_only: readOnly });
      expect((await call(a, 'session.fates', { appSessionId: APP })).output).toEqual({ session: APP_ENGINE, messages: [message('left')] });
      expect((await call(a, 'session.fates', { appSessionId: TERM })).output).toEqual({ session: TERM_ENGINE, messages: [message('left')] });
    }
  });

  it('is refused `grade` to whoever holds a share, whatever its grade, with nothing read, as for an id that names nothing', async () => {
    for (const grade of GRADES) {
      const { f, reads } = await world(shared(grade));
      const b = await open(f, 'B');
      for (const appSessionId of [APP, TERM, 'app-nowhere']) expect([grade, appSessionId, code(await call(b, 'session.fates', { appSessionId }))]).toEqual([grade, appSessionId, 'grade']);
      expect([grade, reads]).toEqual([grade, []]);
    }
  });

  it('is not answered to one who stopped being an owner while it was read', async () => {
    const { f } = await world();
    const a = await open(f, 'A');
    let release = () => {};
    let asked = false;
    f.spine.handle('session.fates', () => ((asked = true), new Promise((resolve) => (release = () => resolve({ session: APP_ENGINE, messages: [message('entered')] })))));
    const answer = call(a, 'session.fates', { appSessionId: APP });
    await until(() => asked, 'the read');
    f.records.set({ lane: 'B', session: APP_ENGINE, owners: [org.B], access: 'listed', shares: [], policyRev: 2 }, APP);
    release();
    expect(code(await answer)).toBe('grade');
  });

  it('answers only for the engine session the asker was judged on', async () => {
    const { f } = await world();
    const a = await open(f, 'A');
    f.spine.handle('session.fates', () => ({ session: 'eng-next', messages: [message('left')] }));
    expect(code(await call(a, 'session.fates', { appSessionId: TERM }))).toBe('unavailable');
    expect(code(await call(a, 'session.fates', { appSessionId: APP }))).toBe('unavailable');
  });

  it('the following of it is no other machine’s to ask', async () => {
    const { f, follows } = await world();
    const a = await open(f, 'A');
    expect(code(await call(a, 'session.fates.follow', { appSessionId: APP, on: true }))).toBe('not-offered');
    expect(follows).toEqual([]);
  });
});

describe('the changes of it', () => {
  const sessions = [['an app session', APP], ['a terminal session', TERM]] as const;

  it.each(sessions)('are followed for the owner of %s while its feed is open, and told on it', async (_what, id) => {
    const { f, follows } = await world();
    const a = await open(f, 'A');
    expect(await feed(a, 'f1', id)).toMatchObject({ t: 'subbed' });
    // said once as it begins: what changed before the machine followed went untold
    await until(() => told(a, 'f1').length === 1, 'the first word');
    expect(follows.map(({ appSessionId, on }) => [appSessionId, on])).toEqual([[id, true]]);
    f.host.emitMachine('session.fatesChanged', { appSessionId: id });
    f.host.emitMachine('session.fatesChanged', { appSessionId: 'app-other' });
    await until(() => told(a, 'f1').length === 2, 'the change');
    expect(told(a, 'f1')).toEqual([{ appSessionId: id }, { appSessionId: id }]);
    await a.channel.send({ t: 'unsub', sub: 'f1' });
    await until(() => follows.at(-1)!.on === false, 'the following let go');
    expect(follows.at(-1)!.client).toBe(follows[0].client);
  });

  it.each(sessions)('of %s reach nobody who may only view, converse or approve, and nothing is followed for them', async (_what, id) => {
    for (const grade of ['view', 'converse', 'approve'] as const) {
      const { f, follows, share } = await world(shared(grade));
      const [a, b] = [await open(f, 'A'), await open(f, 'B')];
      expect(await feed(b, 'f1', id)).toMatchObject({ t: 'subbed' });
      await feed(a, 'f1', id);
      await until(() => told(a, 'f1').length === 1, 'the owner’s');
      share({ ...shared(grade), policyRev: 5 });
      f.host.emitMachine('session.fatesChanged', { appSessionId: id });
      await until(() => told(a, 'f1').length >= 2, 'the owner’s change');
      await sleep(50);
      expect([grade, told(b, 'f1')]).toEqual([grade, []]);
      expect([grade, new Set(follows.map((f) => f.client)).size]).toEqual([grade, 1]);
    }
  });

  it('end for one who stopped being an owner, one that waited for the device’s credit included', async () => {
    const { f, follows } = await world();
    const a = await open(f, 'A');
    const record = { lane: 'B' as const, session: APP_ENGINE, access: 'listed' as const, shares: [{ member: org.A, grade: 'view' as const }] };
    await feed(a, 'f1', APP, 1);
    await until(() => follows.length === 1, 'the following');
    f.host.emitMachine('session.fatesChanged', { appSessionId: APP });
    await sleep(50);
    const before = told(a, 'f1').length;
    f.records.set({ ...record, owners: [org.B], policyRev: 2 }, APP);
    await until(() => follows.at(-1)!.on === false, 'the following let go');
    f.host.emitMachine('session.fatesChanged', { appSessionId: APP });
    await a.channel.send({ t: 'credit', sub: 'f1', bytes: 1024 * 1024 });
    await sleep(100);
    expect(told(a, 'f1').length).toBe(before + 1); // that it ended, and nothing after
    // an owner again: followed and told again
    f.records.set({ ...record, owners: ['@machine'], policyRev: 3 }, APP);
    await until(() => told(a, 'f1').length > before + 1, 'the word as it begins again');
    expect(follows.at(-1)!.on).toBe(true);
  });

  it.each(sessions)('say once that the right to them ended, to an owner of %s who may still view it, whose next read is refused', async (_what, id) => {
    const { f, follows, share } = await world();
    const a = await open(f, 'A');
    await feed(a, 'f1', id);
    await until(() => told(a, 'f1').length === 1, 'the following');
    share({ owners: [org.B], access: 'listed', shares: [{ member: org.A, grade: 'view' }], policyRev: 2 });
    await until(() => told(a, 'f1').length === 2, 'the word that it ended');
    expect(code(await call(a, 'session.fates', { appSessionId: id }))).toBe('grade');
    share({ owners: [org.B], access: 'listed', shares: [{ member: org.A, grade: 'converse' }], policyRev: 3 });
    f.host.emitMachine('session.fatesChanged', { appSessionId: id });
    await sleep(100);
    expect([told(a, 'f1').length, follows.at(-1)!.on, evs(a, 'f1').length > 0]).toEqual([2, false, true]);
    expect(a.inbox.some((m) => m.t === 'ended')).toBe(false);
  });

  it('wait, for a session gone on to another engine session, until the feed is granted on that one', async () => {
    const { f } = await world();
    const a = await open(f, 'A');
    await feed(a, 'f1', APP);
    await until(() => told(a, 'f1').length === 1, 'the following');
    // the record says it first, and the machine follows the next one's from then on; whose that one is isn't known yet
    const record = f.spine.set(APP, 'eng-next', { appId: APP, directory: '/work', additionalDirectories: [], worktree: null });
    f.host.emitMachine('session.changed', { record, revision: 2 });
    f.host.emitMachine('session.fatesChanged', { appSessionId: APP });
    await sleep(100);
    expect(told(a, 'f1')).toHaveLength(1);
    f.records.set({ lane: 'B', session: 'eng-next', owners: ['@machine'] }, APP);
    await until(() => told(a, 'f1').length === 2, 'the change of the session judged');
  });

  it('are not told of the next engine session to one who doesn’t own that, what was queued before included', async () => {
    const { f, follows } = await world();
    const a = await open(f, 'A');
    await feed(a, 'f1', APP, 1);
    await until(() => follows.length === 1, 'the following');
    f.host.emitMachine('session.fatesChanged', { appSessionId: APP });
    await sleep(50);
    const before = told(a, 'f1').length;
    const record = f.spine.set(APP, 'eng-next', { appId: APP, directory: '/work', additionalDirectories: [], worktree: null });
    f.host.emitMachine('session.changed', { record, revision: 2 });
    await a.channel.send({ t: 'credit', sub: 'f1', bytes: 1024 * 1024 });
    await sleep(100);
    expect(told(a, 'f1')).toHaveLength(before);
    f.records.set({ lane: 'B', session: 'eng-next', owners: [org.B], access: 'listed', shares: [{ member: org.A, grade: 'view' }], policyRev: 2 }, APP);
    await until(() => follows.at(-1)!.on === false, 'the following let go');
    await until(() => told(a, 'f1').length === before + 1, 'the word that it ended');
  });

  it('go by the machine’s owners as the org says them now', async () => {
    const { f, follows } = await world(shared('view'));
    const b = await open(f, 'B');
    await feed(b, 'f1', TERM);
    await sleep(50);
    expect(follows).toEqual([]);
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0].owners = [org.A, org.B])));
    await openRemote(f, org.a1, org.A);
    await until(() => told(b, 'f1').length === 1, 'the word to the new owner');
  });

  it('are not told to an app that doesn’t know of them, and nothing is followed for it', async () => {
    const { f, follows } = await world();
    const older = await open(f, 'A', []);
    await feed(older, 'f1', APP);
    f.host.emitMachine('session.fatesChanged', { appSessionId: APP });
    await sleep(50);
    expect(follows).toEqual([]);
    expect(told(older, 'f1')).toEqual([]);
  });

  it('go on for one feed of a session while another of the same app closes', async () => {
    const { follows, f } = await world();
    const a = await open(f, 'A');
    await feed(a, 'f1', APP);
    await feed(a, 'f2', APP);
    await until(() => told(a, 'f2').length === 1 && told(a, 'f1').length === 1, 'both');
    await a.channel.send({ t: 'unsub', sub: 'f1' });
    await sleep(50);
    expect(follows.some(({ on }) => !on)).toBe(false);
    await a.channel.send({ t: 'unsub', sub: 'f2' });
    await until(() => follows.at(-1)!.on === false, 'the following let go');
  });

  it('are let go when two feeds of one app stop being the owner’s at once', async () => {
    const { follows, f, share } = await world();
    const a = await open(f, 'A');
    await feed(a, 'f1', APP);
    await feed(a, 'f2', APP);
    await until(() => told(a, 'f2').length === 1 && told(a, 'f1').length === 1, 'both');
    share({ owners: [org.B], access: 'listed', shares: [{ member: org.A, grade: 'view' }], policyRev: 2 });
    await until(() => told(a, 'f2').length === 2 && told(a, 'f1').length === 2, 'the word that it ended, to both');
    await until(() => follows.at(-1)!.on === false, 'the following let go');
  });
});
