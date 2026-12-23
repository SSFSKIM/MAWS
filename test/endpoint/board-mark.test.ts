// A blocking task's mark on the endpoint (MAWS #994). The Task Board's B3 puts an attention item `board:<task>` on the
// session that asked, the task's title its summary, always silent (src/shared/attention/board-item.ts). A machine's board
// is its owners' alone (the Task Board composite writer's ruling of 2026-12-03; the hosted-store design's owners rule,
// MAWS #1001), so `attention.list` and the
// `attention` feed send that item to one of the machine's owners who views the session, and to nobody else: a member who
// views the session but does not own the machine is sent no `board:` id among the items or the silent ids, and no frame
// for a change of board items alone. Every other item goes as before. Over a real sealed channel, the machine's owners as
// the org's head gives them, for a device that listed `rl2.sheet` (the feed's `{items, silent}` shape) and one that did
// not.
import type { OrgState } from 'org-protocol';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boardItemId } from '@shared/attention/board-item';
import { successor } from './org-fixtures';
import { evs, makeOrg, of, openRemote, snapshot, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';
import type { SessionRecord } from '../../src/endpoint/sources';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

type Item = Record<string, unknown>;
const AT = '2026-12-03T10:00:00.000Z';
/** app-1's engine session: a MAWS-run session, so a sheet item can stand on it. */
const RUN = '5eed0000-0000-4000-8000-0000000000d1';
/** A terminal session's engine session: the index holds it, and its record is lane A's. */
const TERMINAL = '5eed0000-0000-4000-8000-0000000000d9';
const ENGINE: Record<string, string> = { 'app-1': RUN, 'app-2': 'eng-app-2' };
const TITLE = 'Log in to the cloud console';
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** A blocking task's mark on `appSessionId`, as B3's projection makes it. */
const mark = (appSessionId: string, task: string, title = `${TITLE} (${task})`): Item => ({
  id: boardItemId(task),
  appSessionId,
  sessionId: ENGINE[appSessionId],
  kind: 'async_input',
  request: { requestId: task, toolUseId: null, taskId: null, agentId: null },
  summary: title,
  createdAt: AT,
  state: 'pending',
  stateChangedAt: AT,
  expiresAt: null,
});
/** A permission waiting on `appSessionId`. */
const permission = (appSessionId: string, requestId: string): Item => ({ id: `att-${requestId}`, appSessionId, sessionId: ENGINE[appSessionId], kind: 'permission', request: { requestId, toolUseId: `tu-${requestId}`, taskId: null, agentId: null }, summary: 'permission', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null });
/** The sheet's "Question waiting" item of app-1's engine session. */
const question = (q = 'q1'): Item => ({ id: `sheet:${RUN}:${q}`, appSessionId: 'app-1', sessionId: RUN, kind: 'async_input', request: { requestId: q, toolUseId: `call-${q}`, taskId: null, agentId: null }, summary: 'Which one?', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null });
/** The ids the attention service holds silent of `items`: every board item. */
const quiet = (items: Item[]): string[] => items.map((item) => item.id as string).filter((id) => id.startsWith('board:'));

/**
 * The machine, owned by A: app-1 (on RUN) and app-2 are the owners' sessions, each shared with B and with A at `view`;
 * its attention service as the spine answers it; the index's bindings (RUN bound to app-1), readable while `index.ready`.
 */
async function machine() {
  const index = { ready: true };
  const bound = (session: string | undefined) => (session === RUN ? { appSessionId: 'app-1' } : null);
  const f = await startEndpoint(org, started, { sheetBindings: { ready: () => index.ready, of: bound } });
  const items = new Map<string, Item[]>();
  f.spine.handle('attention.list', () => [...items.values()].flat());
  f.spine.handle('attention.snapshot', () => {
    const all = [...items.values()].flat();
    return { items: all, silent: quiet(all) };
  });
  f.spine.handle('sheet.session', (input) => {
    if (!index.ready) throw new Error('the index is unavailable');
    return { placement: bound((input as { session?: string }).session) };
  });
  for (const [appSessionId, engine] of Object.entries(ENGINE)) {
    f.spine.set(appSessionId, engine, { appId: appSessionId });
    f.records.set({ lane: 'B', session: engine, owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }, { member: org.A, grade: 'view' }] }, appSessionId);
  }
  return {
    f,
    index,
    /** The session's items now, with no event. */
    seed(appSessionId: string, list: Item[]): void {
      items.set(appSessionId, list);
    },
    /** The session's items change: `attention.changed`. */
    set(appSessionId: string, list: Item[]): void {
      if (list.length === 0) items.delete(appSessionId);
      else items.set(appSessionId, list);
      f.host.emitMachine('attention.changed', { appSessionId, items: list, silent: quiet(list) });
    },
  };
}

/** A new head of the org, adopted by the endpoint as a revocation delivered out of band is. */
async function deliver(f: Fixture, edit: (s: OrgState) => void): Promise<void> {
  const next = await successor(f.chain.at(-1)!, [org.a1], edit);
  const delivered = await f.endpoint.cli('revoke', ['-'], JSON.stringify(next));
  expect(delivered.code, delivered.out).toBe(0);
  f.chain.push(next);
}

async function list(r: Remote): Promise<Item[]> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name: 'attention.list', input: null });
  const result = await waitFor(r, (m) => m.t === 'result' && m.id === id, 'the result of attention.list');
  expect(result).toMatchObject({ ok: true });
  return result.output as Item[];
}

/** The feed opened: its snapshot's body. */
async function attentionFeed(r: Remote, sub = 'att'): Promise<unknown> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'attention', cursor: null, credit: 4 * 1024 * 1024 });
  expect(await waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), 'the feed’s answer', from)).toMatchObject({ t: 'subbed' });
  return (await snapshot(r, sub, from)).body;
}

const frames = (r: Remote, sub = 'att'): Msg[] => of(r, sub).filter((m) => m.t === 'ev' || m.t === 'ended');

describe.each<[string, string[]]>([
  ['listed `rl2.sheet`', ['rl2.sheet']],
  ['did not list `rl2.sheet`', []],
])('a blocking task’s mark, to a device that %s (MAWS #994)', (_, capabilities) => {
  const listed = capabilities.length > 0;
  /** A snapshot's body as this device is sent it. */
  const snap = (items: Item[]) => (listed ? { items, silent: quiet(items) } : items);
  /** A change's body as this device is sent it. */
  const change = (appSessionId: string, items: Item[]) => (listed ? { appSessionId, items, silent: quiet(items) } : { appSessionId, items });

  it('is sent to a machine owner who views the session, by `attention.list` and by the feed, and each change of it', async () => {
    const m = await machine();
    m.seed('app-1', [permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    const a = await openRemote(m.f, org.a1, org.A, { capabilities });
    expect(await list(a)).toEqual([permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    expect(await attentionFeed(a)).toEqual(snap([permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]));
    // a change of board items alone: a task on a session that holds nothing else
    m.set('app-2', [mark('app-2', 't2')]);
    await until(() => evs(a, 'att').length === 1, 'the owner told of the new task');
    await settle();
    expect(evs(a, 'att').map((e) => e.body)).toEqual([change('app-2', [mark('app-2', 't2')])]);
    expect(await list(a)).toEqual([permission('app-1', 'r1'), mark('app-1', 't1', TITLE), mark('app-2', 't2')]);
  });

  it('of a terminal session, whose record is lane A’s, goes to the same owner where the device places items by their session, and to nobody else', async () => {
    const m = await machine();
    // the index holds the terminal session under an app session of its own, which no listing names
    m.f.spine.set('app-t', TERMINAL, { appId: 'app-t' });
    const record: SessionRecord = { lane: 'A', session: TERMINAL, owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] };
    m.f.records.bindLaneA({ record: (target) => (target.session === TERMINAL ? record : null), onChange: () => () => {} });
    const theirs = { ...mark('app-t', 't9'), sessionId: TERMINAL };
    m.seed('app-t', [theirs]);
    const a = await openRemote(m.f, org.a1, org.A, { capabilities });
    expect(await list(a)).toEqual(listed ? [theirs] : []);
    expect(await attentionFeed(a)).toEqual(snap(listed ? [theirs] : []));
    const b = await openRemote(m.f, org.b1, org.B, { capabilities });
    expect(await list(b)).toEqual([]);
    expect(await attentionFeed(b)).toEqual(snap([]));
    m.set('app-t', []);
    if (listed) await until(() => evs(a, 'att').length === 1, 'the owner told that the task is closed');
    await settle();
    expect(evs(a, 'att').map((e) => e.body)).toEqual(listed ? [change('app-t', [])] : []);
    expect(evs(b, 'att')).toEqual([]);
  });

  it('is sent to a member who views the session but does not own the machine by neither, nor its id among the silent ones, and a change of board items alone sends them no frame', async () => {
    const m = await machine();
    m.seed('app-1', [permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    m.seed('app-2', [mark('app-2', 't2')]);
    const b = await openRemote(m.f, org.b1, org.B, { capabilities });
    expect(await list(b)).toEqual([permission('app-1', 'r1')]);
    expect(await attentionFeed(b)).toEqual(snap([permission('app-1', 'r1')]));
    // changes of board items alone: a task beside the permission, the task on a session holding nothing else closed,
    // the first task closed
    m.set('app-1', [permission('app-1', 'r1'), mark('app-1', 't1', TITLE), mark('app-1', 't3')]);
    m.set('app-2', []);
    m.set('app-1', [permission('app-1', 'r1'), mark('app-1', 't3')]);
    await settle();
    expect(frames(b)).toEqual([]);
    // the feed is live: a change of anything else is its first frame since the snapshot
    m.set('app-1', [permission('app-1', 'r1'), permission('app-1', 'r2'), mark('app-1', 't3')]);
    await until(() => evs(b, 'att').length === 1, 'the permission’s change');
    await settle();
    expect(evs(b, 'att').map((e) => [e.seq, e.body])).toEqual([[1, change('app-1', [permission('app-1', 'r1'), permission('app-1', 'r2')])]]);
    expect(frames(b)).toHaveLength(1);
    expect(await list(b)).toEqual([permission('app-1', 'r1'), permission('app-1', 'r2')]);
    const seen = JSON.stringify(b.inbox);
    expect(seen).not.toContain('board:');
    expect(seen).not.toContain(TITLE);
  });

  it('follows the machine’s owners across a new head: a member made an owner is sent the mark at once, and one no longer an owner has it taken back', async () => {
    const m = await machine();
    m.seed('app-1', [permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    const a = await openRemote(m.f, org.a1, org.A, { capabilities });
    const b = await openRemote(m.f, org.b1, org.B, { capabilities });
    expect(await attentionFeed(a)).toEqual(snap([permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]));
    expect(await attentionFeed(b)).toEqual(snap([permission('app-1', 'r1')]));
    await deliver(m.f, (s) => void (s.machines.find((x) => x.name === 'mini')!.owners = [org.B]));
    await until(() => evs(a, 'att').length === 1 && evs(b, 'att').length === 1, 'both feeds cut again under the new head');
    await settle();
    expect(evs(b, 'att').map((e) => e.body)).toEqual([change('app-1', [permission('app-1', 'r1'), mark('app-1', 't1', TITLE)])]);
    expect(evs(a, 'att').map((e) => e.body)).toEqual([change('app-1', [permission('app-1', 'r1')])]);
    expect(await list(b)).toEqual([permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    expect(await list(a)).toEqual([permission('app-1', 'r1')]);
  });

  it('ends nothing and sends nothing to a member who does not own the machine for a change of board items alone in a session whose sheet item they hold, while the bindings cannot be read', async () => {
    const m = await machine();
    m.seed('app-1', [question(), permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    const b = await openRemote(m.f, org.b1, org.B, { capabilities });
    expect(await attentionFeed(b)).toEqual(snap([question(), permission('app-1', 'r1')]));
    m.index.ready = false; // the device holds the sheet item, which the check cannot judge now
    m.set('app-1', [question(), permission('app-1', 'r1'), mark('app-1', 't1', TITLE), mark('app-1', 't2')]);
    m.set('app-1', [question(), permission('app-1', 'r1'), mark('app-1', 't2')]);
    await settle();
    expect(frames(b)).toEqual([]);
    m.index.ready = true;
    m.set('app-1', [question(), permission('app-1', 'r1'), permission('app-1', 'r2'), mark('app-1', 't2')]);
    await until(() => evs(b, 'att').length === 1, 'the permission’s change');
    await settle();
    expect(evs(b, 'att').map((e) => [e.seq, e.body])).toEqual([[1, change('app-1', [question(), permission('app-1', 'r1'), permission('app-1', 'r2')])]]);
    expect(frames(b)).toHaveLength(1);
    expect(JSON.stringify(b.inbox)).not.toContain('board:');
  });

  // The review of #994, finding 1: a sheet item held back while the bindings could not be read goes on the retry, so a
  // change of marks alone must not send it sooner (its timing would tell a member who does not own the machine that a
  // mark moved).
  it('sends a member who does not own the machine a held-back sheet item on the retry, not sooner because a mark moved', async () => {
    const m = await machine();
    m.index.ready = false;
    m.seed('app-1', [question(), permission('app-1', 'r1'), mark('app-1', 't1', TITLE)]);
    const b = await openRemote(m.f, org.b1, org.B, { capabilities });
    expect(await attentionFeed(b)).toEqual(snap([permission('app-1', 'r1')])); // the question held back, tried again on the retry
    m.index.ready = true;
    m.set('app-1', [question(), permission('app-1', 'r1'), mark('app-1', 't2')]);
    await settle();
    expect(frames(b)).toEqual([]);
    await until(() => evs(b, 'att').length === 1, 'the held-back question, on the retry');
    await settle();
    expect(evs(b, 'att').map((e) => [e.seq, e.body])).toEqual([[1, change('app-1', [question(), permission('app-1', 'r1')])]]);
    expect(frames(b)).toHaveLength(1);
    expect(JSON.stringify(b.inbox)).not.toContain('board:');
  });

  // The review of #994, finding 2: a placement read a mark started while the member owned the machine, failing after
  // they no longer do, is a read their feed no longer needs: it ends nothing.
  it('does not end the feed of a member who stopped owning the machine when a placement read only a mark needed fails', async () => {
    const m = await machine();
    m.seed('app-1', [permission('app-1', 'r1')]);
    const a = await openRemote(m.f, org.a1, org.A, { capabilities });
    expect(await attentionFeed(a)).toEqual(snap([permission('app-1', 'r1')]));
    // app-2's first placement read waits, then fails
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    const dispatch = m.f.spine.dispatch.bind(m.f.spine);
    m.f.spine.dispatch = async (name, input, client, reader): Promise<HostResponse | null> => {
      if (first && name === 'session.get' && (input as { appSessionId?: string }).appSessionId === 'app-2') {
        first = false;
        await held;
        return { t: 'res', id: '0', ok: false, error: { code: 'host_unavailable', message: 'away' } };
      }
      return dispatch(name, input, client, reader);
    };
    m.set('app-2', [mark('app-2', 't2')]); // a session holding only a mark: placed for its owner
    await until(() => !first, 'app-2’s placement read');
    await deliver(m.f, (s) => void (s.machines.find((x) => x.name === 'mini')!.owners = [org.B]));
    await settle();
    release();
    await settle();
    expect(frames(a)).toEqual([]);
    // the feed is live: the permission's change is its first frame since the snapshot
    m.set('app-1', [permission('app-1', 'r1'), permission('app-1', 'r2')]);
    await until(() => evs(a, 'att').length === 1, 'the permission’s change');
    await settle();
    expect(evs(a, 'att').map((e) => [e.seq, e.body])).toEqual([[1, change('app-1', [permission('app-1', 'r1'), permission('app-1', 'r2')])]]);
    expect(frames(a)).toHaveLength(1);
    expect(JSON.stringify(a.inbox)).not.toContain('board:t2');
  });
});
