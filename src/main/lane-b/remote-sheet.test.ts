// A session's question sheet on another machine, through main's adapter (the question sheet's C6.2,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M2, §Q3): the window's five commands as the router
// hands them to remote lane B over a fake link, each gated on the channel it would leave on; the put as one `machine`
// act answered in the sheet's own terms; the machine's `sheet` feed said to the window session by session. The fake link
// judges the `sheet` feed as the link's own table does (src/main/machines/remote/subs.ts, whose suite proves the gate),
// and counts an act when it is made, so a case tells what was made from what was sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { CommandName, EventName } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import type { SheetLine, SheetSummary } from '@shared/sheet/model';
import { FakeLink, MINI, type FakeAct, type FakeSub } from '../../../test/lane-b/fake-link';
import type { MainContext } from '../ipc/router';
import { dispatchOverLink } from '../machines/remote/dispatch';
import type { CallResult } from '../machines/remote/link';
import { createRemoteLaneB, routeLaneB } from './remote';
import { bodyResultOf, putActOf, putResultOf, readSheetChange, readSheetSnapshot } from './remote-sheet';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const SERVES = ['rl2.executor.machine', 'rl2.feeds', 'rl2.sheet'];
const OLDER = ['rl2.executor.machine', 'rl2.feeds']; // an endpoint that does not serve the sheet
const S1 = '5eed0000-0000-4000-8000-0000000000a1';
const S2 = '5eed0000-0000-4000-8000-0000000000b2';
const S3 = '5eed0000-0000-4000-8000-0000000000c3';
const EPOCH = 'sheet:boot-1';
const summary = (session: string, extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session, appSessionId: null, title: null, live: null, seq: 1, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: '2026-11-30T09:59:00.000Z', unreadable: false, ...extra,
});
const line = (key: string, id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by: 'maws' });
const SENT = { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }] };

function lab(peers: string[] = SERVES) {
  const link = new FakeLink();
  link.peers = [...peers]; // each channel's listing is its own array, as the real link's is
  let links = new Map<MachineRef, FakeLink>([[MINI, link]]);
  const roster = new Set<(machines: readonly MachineRef[]) => void>();
  const emitted: Array<{ machine: MachineRef; name: EventName; payload: Record<string, unknown> }> = [];
  const logs: string[] = [];
  const adapter = createRemoteLaneB({
    local: LOCAL,
    layout: { get: () => null, onChange: () => () => {} },
    remote: (machine) => links.get(machine) ?? null,
    onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
    emit: (machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ machine, name, payload: payload as Record<string, unknown> });
    },
    timing: { sendPendingMs: 60_000, feedRetryMs: [1000, 30_000] },
    log: (logged) => void logs.push(logged),
  });
  // the manager's path, as the composition root makes it: everything the adapter does not take goes as a call by grade
  const route = routeLaneB(async (machine, name, input) => dispatchOverLink(links.get(machine)!, name, input), (machine) => links.get(machine) ?? null, adapter);
  const ctx: MainContext = { client: endableClientRef('page-1'), target: MINI };
  let seq = 0;
  const feeds = () => link.subs.filter((sub) => sub.request.feed === 'sheet');
  const feed = () => link.open().find((sub) => sub.request.feed === 'sheet')!;
  return {
    link,
    adapter,
    logs,
    cmd: (name: string, input: unknown) => route(MINI, name as CommandName, input, ctx),
    rosterIs(next: Map<MachineRef, FakeLink>) {
      links = next;
      for (const listener of [...roster]) listener([...next.keys()]);
    },
    feeds,
    feed,
    /** An opening of the feed: its `subbed` and its snapshot, `{sessions}`. */
    snapshot(summaries: unknown[], sub: FakeSub = feed()) {
      sub.sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
      sub.sink.snapshot({ epoch: EPOCH, seq: 0 }, { sessions: summaries });
    },
    change: (session: string, next: SheetSummary | null, sub: FakeSub = feed()) => sub.sink.event({ epoch: EPOCH, seq: ++seq }, { session, summary: next }),
    /** What was said to the window as the machine's `sheet.changed`, `[session, seq or null]` in order. */
    said: () => emitted.filter((e) => e.name === 'sheet.changed').map((e) => [e.payload.session, (e.payload.summary as SheetSummary | null)?.seq ?? null] as const),
    emitted,
  };
}

/** The lab with the roster said and the feed's first `sub` made. */
async function opened(peers: string[] = SERVES) {
  const l = lab(peers);
  l.rosterIs(new Map([[MINI, l.link]]));
  await vi.advanceTimersByTimeAsync(0);
  return l;
}

const READS = [
  ['sheet.view', { session: S1, page: 0 }],
  ['sheet.lookup', { session: S1, keys: ['maws-00000001'], ids: ['q1'] }],
  ['sheet.body', { session: S1, of: { ref: 'a'.repeat(64) } }],
] as const;

describe('the gate (Z3)', () => {
  it('sends nothing of the sheet on a channel whose endpoint lists no `rl2.sheet`, and answers each name here', async () => {
    const l = await opened(OLDER);
    expect(l.feeds()).toHaveLength(1);
    expect(l.feeds()[0]).toMatchObject({ sent: 0, closed: true }); // made, ended `not-offered` by the link's table, never sent
    for (const [name, input] of READS) {
      const answer = await l.cmd(name, input);
      expect(answer, name).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: `${name}: machine mini does not serve question sheets` } });
    }
    expect(await l.cmd('sheet.put', { session: S1, lines: [line('maws-00000001')] })).toEqual({ ok: true, value: { ok: false, why: 'refused', message: 'update MAWS on mini and try again' } });
    expect(await l.cmd('sheet.list', {})).toEqual({ ok: true, value: { sessions: [], door: { known: false } } });
    expect(l.link.calls).toEqual([]);
    expect(l.link.acts).toEqual([]);
    // the feed is not asked again on that channel
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.feeds()).toHaveLength(1);
  });

  it('with no channel current, sends no call and no `sub`, and holds a put as one act made and not transmitted', async () => {
    const l = lab();
    l.link.lose();
    l.rosterIs(new Map([[MINI, l.link]]));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()).toEqual([]);
    for (const [name, input] of READS) expect(await l.cmd(name, input), name).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: `${name}: machine mini is not reachable` } });
    expect(await l.cmd('sheet.list', {})).toEqual({ ok: true, value: { sessions: [], door: { known: false } } });
    expect(l.link.calls).toEqual([]);

    // as the act table holds it: waiting for a channel, nothing on the wire
    l.link.onAct = (act) => {
      if (l.link.peerCapabilities() === null) act.move('waiting');
    };
    const answers: unknown[] = [];
    void l.cmd('sheet.put', { session: S1, lines: [line('maws-00000001')] }).then((answer) => answers.push(answer));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts).toHaveLength(1);
    expect(l.link.acts[0]!.progress()).toBe('waiting');
    expect(l.link.acts[0]!.request).toMatchObject({ requires: 'rl2.sheet' });

    // its first channel's endpoint lists no `rl2.sheet`: the table ends it `not-offered`, unsent, and the Send is released
    l.link.relink([...OLDER]);
    l.link.acts[0]!.settle({ state: 'refused', reason: 'not-offered' });
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual([{ ok: true, value: { ok: false, why: 'refused', message: 'update MAWS on mini and try again' } }]);

    // a put held for a channel whose endpoint serves the sheet goes there, and answers the door's word
    l.link.lose();
    void l.cmd('sheet.put', { session: S1, lines: [line('maws-00000002')] }).then((answer) => answers.push(answer));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts[1]!.progress()).toBe('waiting');
    l.link.relink([...SERVES]);
    l.link.acts[1]!.move('accepted');
    l.link.acts[1]!.settle({ state: 'done', result: SENT });
    await vi.advanceTimersByTimeAsync(0);
    expect(answers[1]).toEqual({ ok: true, value: SENT });
  });

  it('holds a put made with no channel for the link’s minute, then answers it as not sent, held to be sent again', async () => {
    const l = await opened();
    l.link.lose();
    l.link.onAct = (act) => act.move('waiting');
    const answer = l.cmd('sheet.put', { session: S1, lines: [line('maws-00000001')] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await answer).toEqual({ ok: true, value: { ok: false, why: 'failed', message: 'mini is offline' } });
  });

  it('refuses `sheet.read`, `sheet.upload` and `sheet.session` before the link, whatever the listing: the adapter takes none of them', async () => {
    const l = await opened();
    for (const name of ['sheet.read', 'sheet.upload', 'sheet.session'] as CommandName[]) {
      expect(l.adapter.handles(name), name).toBe(false);
      const input = name === 'sheet.upload' ? { session: S1, mediaType: 'image/png', data: '' } : { session: S1 };
      expect((await l.cmd(name, input)).ok, name).toBe(false);
    }
    for (const name of ['sheet.view', 'sheet.lookup', 'sheet.body', 'sheet.put', 'sheet.list'] as CommandName[]) expect(l.adapter.handles(name), name).toBe(true);
    expect(l.link.calls).toEqual([]);
    expect(l.link.acts).toEqual([]);
  });
});

describe('the reads', () => {
  it('sends a page and a lookup on the channel just read, `oneChannel`, and reads their output with the registry’s codec', async () => {
    const l = await opened();
    const page = { v: 1, session: S1, exists: true, seq: 3, cut: '0'.repeat(32), page: 0, pages: 1, items: [], door: { known: false } };
    const lookup = { seq: 3, sent: [], closed: {}, tooLarge: { keys: [], ids: [] } };
    l.link.answers.set('sheet.view', () => ({ ok: true, output: page }));
    l.link.answers.set('sheet.lookup', () => ({ ok: true, output: lookup }));
    expect(await l.cmd('sheet.view', { session: S1, page: 0 })).toEqual({ ok: true, value: page });
    expect(await l.cmd('sheet.lookup', { session: S1, keys: ['maws-00000001'], ids: ['q1'] })).toEqual({ ok: true, value: lookup });
    expect(l.link.calls).toEqual([
      { name: 'sheet.view', input: { session: S1, page: 0 } },
      { name: 'sheet.lookup', input: { session: S1, keys: ['maws-00000001'], ids: ['q1'] } },
    ]);
    // a page that doesn't read is the machine's fault, said as such
    l.link.answers.set('sheet.view', () => ({ ok: true, output: { ...page, cut: 'not-a-cut' } }));
    expect(await l.cmd('sheet.view', { session: S1, page: 0 })).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  it.each(READS)('fails %s when its channel ends under it, and carries it to no next channel', async (name, input) => {
    const l = await opened();
    l.link.answers.set(name, () => new Promise<CallResult>(() => {}));
    const answer = l.cmd(name, input);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.calls.map((call) => call.name)).toEqual([name]);
    l.link.lose();
    expect(await answer).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    l.link.relink([...SERVES]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(l.link.calls.filter((call) => call.name === name)).toHaveLength(1);
  });

  it('answers a body as the value, a body over the bound as the refusal `too-large`, and a machine’s refusal by its code', async () => {
    const l = await opened();
    l.link.answers.set('sheet.body', () => ({ ok: true, output: { kind: 'text', text: 'hello' } }));
    expect(await l.cmd('sheet.body', { session: S1, of: { ref: 'a'.repeat(64) } })).toEqual({ ok: true, value: { kind: 'text', text: 'hello' } });
    l.link.answers.set('sheet.body', () => ({ ok: true, output: { kind: 'too-large' } }));
    expect(await l.cmd('sheet.body', { session: S1, of: { ref: 'a'.repeat(64) } })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'too-large' } } });
    l.link.answers.set('sheet.body', () => ({ ok: false, error: { code: 'grade' } }));
    expect(await l.cmd('sheet.body', { session: S1, of: { ref: 'a'.repeat(64) } })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'grade' } } });
  });
});

describe('bodyResultOf (Z6)', () => {
  it('reads a text or an image body as the value, `too-large` as that refusal, and anything else as `internal`', () => {
    expect(bodyResultOf('mini', { kind: 'text', text: 'hi' })).toEqual({ ok: true, value: { kind: 'text', text: 'hi' } });
    expect(bodyResultOf('mini', { kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' })).toEqual({ ok: true, value: { kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' } });
    expect(bodyResultOf('mini', { kind: 'gone' })).toEqual({ ok: true, value: { kind: 'gone' } });
    const large = bodyResultOf('mini', { kind: 'too-large' });
    expect(large).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'too-large' } } });
    for (const output of [null, { kind: 'too-large', bytes: 9 }, { kind: 'video' }, 'text']) {
      const read = bodyResultOf('mini', output);
      expect(read.ok, JSON.stringify(output)).toBe(false);
      if (!read.ok) expect([read.error.code, read.error.issues], JSON.stringify(output)).toEqual(['internal', undefined]);
    }
  });
});

describe('the put (Z5)', () => {
  it('is one `machine` act, its session in its args alone and its lines as the window built them, answered at its outcome', async () => {
    const l = await opened();
    const lines = [line('maws-00000001'), { v: 1 as const, key: 'maws-00000002', kind: 'dismiss' as const, id: 'q2', by: 'maws' as const }];
    const answer = l.cmd('sheet.put', { session: S1, lines });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts).toHaveLength(1);
    const { request } = l.link.acts[0]!;
    expect(request).toEqual({ action: 'sheet.put', args: { session: S1, lines }, executor: 'machine', requires: 'rl2.sheet', sendBy: expect.any(Number) });
    expect(request).not.toHaveProperty('session');
    expect(request).not.toHaveProperty('context');
    expect(request).not.toHaveProperty('requestDigest');
    expect(request).not.toHaveProperty('stepUp'); // the link's default, `if-asked` (C6.1's N7: none is asked of a native device)
    l.link.acts[0]!.settle({ state: 'done', result: SENT });
    expect(await answer).toEqual({ ok: true, value: SENT });
    expect(putActOf({ session: S1, lines }, 5)).toEqual({ ...request, sendBy: 5 });
  });

  it('answers `failed` at the pending bound, the act still the link’s to settle, and its late outcome changes no answer', async () => {
    const l = await opened();
    const answers: unknown[] = [];
    void l.cmd('sheet.put', { session: S1, lines: [line('maws-00000001')] }).then((answer) => answers.push(answer));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(answers).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(answers).toEqual([{ ok: true, value: { ok: false, why: 'failed', message: 'mini took the request but hasn’t confirmed it' } }]);
    const act: FakeAct = l.link.acts[0]!;
    expect(act.settled).toBeNull(); // not abandoned: the link goes on querying it
    act.settle({ state: 'done', result: SENT });
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toHaveLength(1);
    expect(l.logs.some((logged) => logged.includes(`sheet.put on mini/${S1} (${act.opId}) settled late: done`))).toBe(true);
  });

  it('sends the same lines again, after a `failed` answer, as a second act under another operation id with the same keys', async () => {
    const l = await opened();
    const lines = [line('maws-00000001')];
    const first = l.cmd('sheet.put', { session: S1, lines });
    await vi.advanceTimersByTimeAsync(0);
    l.link.acts[0]!.settle({ state: 'unknown', reason: 'expired' });
    expect(await first).toMatchObject({ ok: true, value: { ok: false, why: 'failed' } });
    const second = l.cmd('sheet.put', { session: S1, lines });
    await vi.advanceTimersByTimeAsync(0);
    l.link.acts[1]!.settle({ state: 'done', result: SENT });
    expect(await second).toEqual({ ok: true, value: SENT });
    expect(l.link.acts[1]!.opId).not.toBe(l.link.acts[0]!.opId);
    expect(l.link.acts[1]!.request.args).toEqual(l.link.acts[0]!.request.args);
  });
});

describe('putResultOf (§Q3)', () => {
  it('answers the door’s word where it ran, and `failed` for a result this build doesn’t read', () => {
    expect(putResultOf('mini', { state: 'done', result: SENT })).toEqual(SENT);
    const busy = { ok: false, why: 'busy', message: 'The sheet was busy; send again.' };
    expect(putResultOf('mini', { state: 'done', result: busy })).toEqual(busy);
    expect(putResultOf('mini', { state: 'done', result: { ok: 'maybe' } })).toEqual({ ok: false, why: 'failed', message: 'mini answered the Send in a form this build doesn’t read' });
  });

  it('releases the Send, with the reason alone, for a refusal the same lines would meet again', () => {
    expect(putResultOf('mini', { state: 'refused', reason: 'grade' })).toEqual({ ok: false, why: 'refused', message: 'you can read this session but not act on it' });
    expect(putResultOf('mini', { state: 'refused', reason: 'not-offered' })).toEqual({ ok: false, why: 'refused', message: 'update MAWS on mini and try again' });
    expect(putResultOf('mini', { state: 'refused', reason: 'read-only' })).toEqual({ ok: false, why: 'refused', message: 'mini is in read-only mode' });
    for (const reason of ['class', 'malformed', 'too-large']) expect(putResultOf('mini', { state: 'refused', reason }), reason).toEqual({ ok: false, why: 'refused', message: `mini refused it (${reason})` });
  });

  it('holds the lines to be sent again for every other end, its message the reason alone, never beginning "Not sent"', () => {
    const failedWith = (message: string) => ({ ok: false, why: 'failed', message });
    expect(putResultOf('mini', { state: 'refused', reason: 'offline' })).toEqual(failedWith('mini is offline'));
    expect(putResultOf('mini', { state: 'refused', reason: 'unavailable' })).toEqual(failedWith('mini is busy; try again in a moment'));
    expect(putResultOf('mini', { state: 'refused', reason: 'stale' })).toEqual(failedWith('mini refused it (stale)'));
    expect(putResultOf('mini', { state: 'refused', reason: 'step-up-cancelled' })).toEqual(failedWith('mini refused it (step-up-cancelled)'));
    expect(putResultOf('mini', { state: 'not-sent' })).toEqual(failedWith('mini never received it'));
    expect(putResultOf('mini', { state: 'unknown', reason: 'expired' })).toEqual(failedWith('mini took the request but its answer was lost'));
    expect(putResultOf('mini', { state: 'failed', error: { code: 'internal', message: 'the door went away' } })).toEqual(failedWith('the door went away'));
    expect(putResultOf('mini', null)).toEqual(failedWith('mini took the request but hasn’t confirmed it'));
    // the window draws a failed Send's message under its own "Not sent." (memory.ts `settle`), so none may say it again
    const outcomes = [
      ...['offline', 'unavailable', 'stale', 'step-up-cancelled', 'busy', 'restart', 'expired'].map((reason) => ({ state: 'refused' as const, reason })),
      { state: 'not-sent' as const },
      { state: 'unknown' as const, reason: 'expired' },
      { state: 'unknown' as const, reason: 'channel-lost' },
      { state: 'failed' as const, error: { code: 'busy' } },
      null,
    ];
    for (const outcome of outcomes) {
      const result = putResultOf('mini', outcome);
      expect([JSON.stringify(outcome), result.ok ? 'ok' : result.why], JSON.stringify(outcome)).toEqual([JSON.stringify(outcome), 'failed']);
      if (!result.ok) expect(result.message, JSON.stringify(outcome)).not.toMatch(/^Not sent/);
    }
  });
});

describe('the feed (Z4)', () => {
  it('says a snapshot session by session, then null for one a later snapshot no longer names, and each change', async () => {
    const l = await opened();
    expect(l.feed().request).toEqual({ feed: 'sheet' });
    expect(l.feed().sent).toBe(1);
    l.snapshot([summary(S1), summary(S2, { seq: 2 })]);
    expect(l.said()).toEqual([[S1, 1], [S2, 2]]);
    l.snapshot([summary(S2, { seq: 3 })]);
    expect(l.said().slice(2)).toEqual([[S2, 3], [S1, null]]);
    l.change(S3, summary(S3, { seq: 4 }));
    l.change(S2, null);
    expect(l.said().slice(4)).toEqual([[S3, 4], [S2, null]]);
    expect(l.emitted.filter((e) => e.name === 'sheet.changed').every((e) => e.machine === MINI)).toBe(true);
    // the list is what the feed holds, with the neutral door, and is never sent over the link
    expect(await l.cmd('sheet.list', {})).toEqual({ ok: true, value: { sessions: [summary(S3, { seq: 4 })], door: { known: false } } });
    expect(l.link.calls).toEqual([]);
  });

  it('reads a snapshot’s summaries each on its own and a change by the event’s schema; anything else is null', () => {
    expect(readSheetSnapshot({ sessions: [summary(S1), { session: 'nope' }, summary(S2)] })).toEqual([summary(S1), summary(S2)]);
    for (const value of [null, [], { sessions: 'x' }, { omitted: 'too-large' }]) expect(readSheetSnapshot(value), JSON.stringify(value)).toBeNull();
    expect(readSheetChange({ session: S1, summary: summary(S1) })).toEqual({ session: S1, summary: summary(S1) });
    expect(readSheetChange({ session: S1, summary: null })).toEqual({ session: S1, summary: null });
    for (const body of [null, { session: 'nope', summary: null }, { session: S1 }, { session: S1, summary: { seq: -1 } }]) expect(readSheetChange(body), JSON.stringify(body)).toBeNull();
  });

  it('lets go of a body that doesn’t read, or one too large to carry, and opens again on the backoff, keeping what it holds', async () => {
    const l = await opened();
    l.snapshot([summary(S1)]);
    const first = l.feed();
    l.change(S1, { session: S1 } as unknown as SheetSummary);
    expect(first.closed).toBe(true);
    expect(l.logs.some((logged) => logged.includes('a change that doesn’t read'))).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(l.feeds()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.feeds()).toHaveLength(2);
    l.feed().sink.event({ epoch: EPOCH, seq: 9 }, { omitted: 'too-large', bytes: 5_000_000 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(l.feeds()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.feeds()).toHaveLength(3);
    expect(l.said()).toEqual([[S1, 1]]); // nothing was said gone meanwhile
    l.snapshot([summary(S1, { seq: 5 })]);
    expect(l.said()).toEqual([[S1, 1], [S1, 5]]);
  });

  it('opens again at once after `behind` and on a doubling backoff after `unavailable`, keeping what it holds; a link down says nothing', async () => {
    const l = await opened();
    l.snapshot([summary(S1)]);
    l.feed().sink.ended('behind');
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()).toHaveLength(2);
    l.feed().sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(999);
    expect(l.feeds()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.feeds()).toHaveLength(3);
    l.feed().sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(1999);
    expect(l.feeds()).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(l.feeds()).toHaveLength(4);
    l.link.set('down');
    l.link.set('up');
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()).toHaveLength(4); // the link keeps its subscription across its channels
    expect(l.said()).toEqual([[S1, 1]]);
  });

  it('says every session gone when the machine leaves the roster, and keeps what it holds for a link made again', async () => {
    const l = await opened();
    l.snapshot([summary(S1), summary(S2)]);
    const again = new FakeLink();
    again.peers = [...SERVES];
    l.rosterIs(new Map([[MINI, again]]));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toEqual([[S1, 1], [S2, 1]]);
    const sub = again.open().find((s) => s.request.feed === 'sheet')!;
    expect(sub.sent).toBe(1);
    sub.sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
    sub.sink.snapshot({ epoch: EPOCH, seq: 0 }, { sessions: [summary(S1, { seq: 2 })] });
    expect(l.said().slice(2)).toEqual([[S1, 2], [S2, null]]);
    l.rosterIs(new Map());
    expect(l.said().slice(4)).toEqual([[S1, null]]);
    expect(sub.closed).toBe(true);
  });

  it('serving, then a channel without `rl2.sheet`, then one with it: every held session said null, none listed, then a fresh snapshot', async () => {
    const l = await opened();
    l.snapshot([summary(S1), summary(S2)]);
    expect(await l.cmd('sheet.list', {})).toMatchObject({ ok: true, value: { sessions: [{ session: S1 }, { session: S2 }] } });
    l.link.lose();
    l.link.relink([...OLDER]); // the machine came back as a build that does not serve the sheet: the link's table ends the feed there
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()[0]).toMatchObject({ sent: 1, closed: true });
    expect(l.said().slice(2)).toEqual([[S1, null], [S2, null]]);
    expect(await l.cmd('sheet.list', {})).toEqual({ ok: true, value: { sessions: [], door: { known: false } } });
    expect(l.feeds()).toHaveLength(1); // not asked again on that channel
    l.link.lose();
    l.link.relink([...SERVES]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()).toHaveLength(2);
    expect(l.feed().sent).toBe(1);
    l.snapshot([summary(S2, { seq: 7 })]);
    expect(l.said().slice(4)).toEqual([[S2, 7]]);
    expect(await l.cmd('sheet.list', {})).toEqual({ ok: true, value: { sessions: [summary(S2, { seq: 7 })], door: { known: false } } });
  });

  it('keeps what it holds after any other end, and asks again only when the channel’s listing changes', async () => {
    const l = await opened();
    l.snapshot([summary(S1)]);
    l.feed().sink.ended('grade');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.feeds()).toHaveLength(1);
    expect(l.said()).toEqual([[S1, 1]]);
    expect(l.logs.some((logged) => logged.includes('the sheet feed of mini ended grade'))).toBe(true);
    l.link.lose();
    l.link.relink([...SERVES]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.feeds()).toHaveLength(2);
  });

  it('closes its feed at the adapter’s stop', async () => {
    const l = await opened();
    l.adapter.stop();
    expect(l.feeds()[0]!.closed).toBe(true);
  });
});
