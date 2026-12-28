// What waits on another Mac that is offline (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6), as main
// judges it: the link's attention feed over a link in memory (src/main/lane-b/remote-attention.ts, unchanged by this), its
// `sheet` words, and a stand-in for the app's client of the store. What the rule itself says of a record is
// src/shared/attention/offline.test.ts's; that a Mac's daemon and the hub do what is stood in for here is
// test/endpoint/question-app.local.test.ts's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PressLine, StoreRead } from '../../../apps/org-protocol/src/index.ts';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import { validateEventPayload } from '@shared/ipc/validate';
import type { LinkWord } from '@shared/attention/offline';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import type { CopiedPress } from '@shared/store-client/copy';
import type { StoreConnection, WindowMachine } from '@shared/store-client/window';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { item as builtItem } from '../../../test/support/builders';
import { markOf, questionRead, type QuestionReadOptions } from '../../../test/support/question-read';
import { startNotifier, type NotifierDeps, type NotifierView } from '../attention/notifier';
import { createRemoteAttention, isGreyed } from '../lane-b/remote-attention';
import type { StandingAct } from './store';
import { createStoreWaits, HUB_OUT_MS, RETURN_HOLD_MS } from './waits';

const S1 = '5e550000-0000-4000-8000-000000000001';
const S2 = '5e550000-0000-4000-8000-000000000002';
const T = '2026-12-22T10:00:00.000Z';
const EPOCH = 'attention:boot-1';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T));
});
afterEach(() => vi.useRealTimers());

const permission = (app: string): AttentionItem => builtItem(app, 'permission', T);
/** The link's item of a question, as the Mac's own spine makes it. */
const asked = (session: string, id: string, row = session): AttentionItem => ({
  id: `sheet:${session}:${id}` as AttentionId,
  appSessionId: row as AppSessionId,
  sessionId: session as AttentionItem['sessionId'],
  kind: 'async_input',
  request: { requestId: id, toolUseId: `call-${id}`, taskId: null, agentId: null } as AttentionItem['request'],
  summary: `Question ${id}?`,
  createdAt: T,
  state: 'pending',
  stateChangedAt: T,
  expiresAt: null,
});
const answer = (id: string, key = `line-${id}-0001`): PressLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'] });

function lab() {
  const link = new FakeLink(MINI);
  link.peers = ['rl2.executor.machine', 'rl2.feeds', 'rl2.sheet', 'rl2.store-question'];
  const roster = new Set<(machines: readonly MachineRef[]) => void>();
  const said: Array<{ name: string; payload: Record<string, unknown> }> = [];
  const lanes = new Map<string, 'A' | 'B'>([[S1, 'A'], [S2, 'A'], ['app-1', 'B']]);
  const attention = createRemoteAttention({
    remote: () => link,
    onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
    emit: (_machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      said.push({ name, payload: payload as Record<string, unknown> });
    },
    streamItems: () => [],
    laneOf: (_machine, session) => lanes.get(session) ?? null,
    holds: () => false,
    log: () => {},
  });

  // the store
  const store = {
    state: { state: 'up' } as StoreConnection,
    on: true,
    questions: [] as StoreRead[],
    tasks: [] as StoreRead[],
    presses: [] as CopiedPress[],
    acts: [] as StandingAct[],
    cancelled: [] as string[],
    listed: T,
    indexed: true,
  };
  const moved = new Set<() => void>();
  const words = new Map<string, LinkWord>();
  const worded = new Set<(machine: MachineRef) => void>();
  const kind = (name: string, presses: CopiedPress[]) => ({ kind: name, listed: store.listed, status: { on: store.on, readOnly: false, set: name === 'task' ? 12 : 4 }, loading: false, presses });
  const waits = createStoreWaits({
    store: {
      connection: () => store.state,
      machines: () => [{ ref: MINI, name: 'mini', store: true, heard: T, silent: false, indexed: store.indexed, kinds: !store.indexed ? [] : [kind('question', store.presses), kind('task', [])] }] as unknown as WindowMachine[],
      records: (_machine, name) => (!store.on ? [] : name === 'question' ? store.questions : store.tasks),
      acts: () => store.acts,
      onChanged: (listener) => (moved.add(listener), () => void moved.delete(listener)),
      cancel: async (_machine, press) => {
        store.cancelled.push(press);
        const at = store.presses.find((p) => p.key === press)!;
        settle(press, { state: 'answered', key: press, at: T, end: 'cancelled' });
        expect(at.standing.state).toBe('waiting');
      },
    },
    words: () => words,
    onWords: (listener) => (worded.add(listener), () => void worded.delete(listener)),
    laneOf: (_machine, session) => lanes.get(session) ?? null,
    member: () => 'member-a',
    log: () => {},
  });
  const tell = () => {
    for (const listener of [...moved]) listener();
  };
  const settle = (key: string, standing: CopiedPress['standing']) => {
    store.presses = store.presses.map((p) => (p.key === key ? { ...p, standing } : p));
    if (standing.state === 'answered' && !('receipt' in standing)) store.acts = store.acts.filter((a) => a.press !== key);
    tell();
  };
  for (const listener of roster) listener([MINI]);
  attention.join(waits);

  const snapshot = (...items: AttentionItem[]) => {
    const sub = link.open().find((s) => s.request.feed === 'attention')!;
    sub.sink.subbed('snapshot', { epoch: EPOCH, seq: 0 });
    sub.sink.snapshot({ epoch: EPOCH, seq: 0 }, { items, silent: [] });
  };
  let seq = 0;
  const change = (app: string, items: AttentionItem[]) => link.open().find((s) => s.request.feed === 'attention')!.sink.event({ epoch: EPOCH, seq: ++seq }, { appSessionId: app, items, silent: [] });
  return {
    link, attention, waits, store, words, lanes, said, tell, settle, snapshot, change,
    word: (session: string, word: LinkWord) => void words.set(session, word),
    /** The link's drop, and the minute after which the app shows the Mac offline. */
    offline() {
      link.set('down', null);
      vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS);
    },
    back(...items: AttentionItem[]) {
      link.set('up');
      snapshot(...items);
    },
    copy: (session: string, options: QuestionReadOptions) => {
      store.questions = [...store.questions.filter((r) => r.envelope.id !== session), questionRead(session, options)];
      tell();
    },
    /** A press of this device's, as its sending begins. */
    press(key: string, record: string, lines: PressLine[], standing: CopiedPress['standing'] = { state: 'waiting' }) {
      store.acts = [...store.acts, { press: key, machine: MINI, name: 'mini', kind: 'question', record, title: '', lines, at: new Date().toISOString(), sending: false }];
      store.presses = [...store.presses, { key, record, recorded: T, lines, standing }];
      tell();
    },
    /** What waits, by row: an id that counts as it is, a greyed one in brackets. */
    shows() {
      const machine = attention.machine(MINI)!;
      return Object.fromEntries([...machine.sessions].map(([row, items]) => [row, items.map((i) => (isGreyed(machine, i) ? `(${i.id})` : i.id)).join(' ')]));
    },
    stored: () => (attention.machine(MINI)!.stored ?? []).map((s) => s.session),
  };
}
const q = (session: string, id: string) => `sheet:${session}:${id}`;
const appended = (key: string, verdicts: Record<string, Record<string, unknown>> = {}): CopiedPress['standing'] => ({ state: 'answered', key, at: T, receipt: { sheet: 'appended', lines: 1 }, verdicts });

describe('a Mac shown offline', () => {
  it('counts a question the copy holds and does not grey it, beside a permission request that stays greyed; with the hub out of reach for a minute both are greyed', () => {
    const l = lab();
    const p = permission(S1);
    l.snapshot(p, asked(S1, 'q1'));
    l.word(S1, { mark: markOf(3), open: ['q1'], heard: ['q1'] });
    l.copy(S1, { open: ['q1'], mark: markOf(3) });
    expect(l.said.at(-1)!.payload).toEqual({ machine: MINI, items: [p, asked(S1, 'q1')], greyed: false, reported: true }); // awake: the link's alone, as ever
    expect(l.stored()).toEqual([]);

    l.offline();
    expect(l.shows()).toEqual({ [S1]: `(${p.id}) ${q(S1, 'q1')}` });
    expect(l.stored()).toEqual([S1]);
    expect(l.said.at(-1)!.payload).toEqual({ machine: MINI, items: [p, asked(S1, 'q1')], greyed: true, answerable: [q(S1, 'q1')], stored: [{ session: S1, row: S1, settled: [], beside: [] }] });

    l.store.state = { state: 'down', cause: 'unreachable', since: T };
    l.tell();
    vi.advanceTimersByTime(HUB_OUT_MS - 1);
    expect(l.shows()).toEqual({ [S1]: `(${p.id}) ${q(S1, 'q1')}` });
    vi.advanceTimersByTime(2);
    expect(l.shows()).toEqual({ [S1]: `(${p.id}) (${q(S1, 'q1')})` });
    expect(l.said.at(-1)!.payload).toMatchObject({ greyed: true, answerable: [] }); // the windows are told as the minute ends
    l.store.state = { state: 'up' };
    l.tell();
    expect(l.shows()).toEqual({ [S1]: `(${p.id}) ${q(S1, 'q1')}` });
  });

  it('greys what only the hub could answer a minute after it went, however often the connection is tried meanwhile', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    const tries = 4;
    for (let i = 0; i < tries; i++) {
      l.store.state = { state: 'down', cause: 'unreachable', since: T };
      l.tell();
      expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
      vi.advanceTimersByTime(HUB_OUT_MS / tries);
    }
    expect(l.shows()).toEqual({ [S1]: `(${q(S1, 'q1')})` });
  });

  it('adds nothing while the kind is not sent, or before the minute: the link’s items as today', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1', 'q2'] });
    l.store.on = false;
    l.offline();
    expect(l.said.at(-1)!.payload).toEqual({ machine: MINI, items: [asked(S1, 'q1')], greyed: true });
    const m = lab();
    m.snapshot(asked(S1, 'q1'));
    m.copy(S1, { open: ['q1', 'q2'] });
    m.link.set('down', null);
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS - 1);
    expect(m.shows()).toEqual({ [S1]: q(S1, 'q1') });
  });

  it('lets what the copy learns while the Mac is offline take the place of the link’s word', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.word(S1, { mark: markOf(3), open: ['q1'], heard: ['q1'] });
    l.offline();
    expect(l.shows()).toEqual({ [S1]: `(${q(S1, 'q1')})` });
    l.copy(S1, { open: ['q1', 'q2'], mark: markOf(4) });
    expect(l.shows()).toEqual({ [S1]: `${q(S1, 'q1')} ${q(S1, 'q2')}` });
    l.copy(S1, { open: ['q2'], mark: markOf(5) });
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    // the record leaves the copy, which is no word: what the link listed stays, greyed
    l.store.questions = [];
    l.tell();
    expect(l.shows()).toEqual({ [S1]: `(${q(S1, 'q1')})` });
    expect(l.stored()).toEqual([]);
  });

  it('gives the question of a session that has no listing a row of its own, and takes it back when one comes', async () => {
    const l = lab();
    l.link.set('down', null);
    l.lanes.clear();
    vi.advanceTimersByTime(REMOTE_ACT_PENDING_MS);
    const rows: number[] = [];
    l.waits.onRows(() => rows.push(l.waits.rows().length));
    l.copy(S1, { open: ['q1'], appSessionId: 'app-9' });
    l.copy(S2, { open: ['q4'] });
    expect(l.shows()).toEqual({ 'app-9': q(S1, 'q1'), [S2]: q(S2, 'q4') });
    await Promise.resolve();
    expect(l.waits.rows()).toMatchObject([{ session: 'app-9', lane: 'B', title: 'Header q1', mine: true }, { session: S2, lane: 'A', title: 'Header q4' }]);
    l.lanes.set('app-9', 'B').set(S2, 'A');
    l.attention.rowsChanged();
    await Promise.resolve();
    expect(l.waits.rows()).toEqual([]);
    expect(rows.at(-1)).toBe(0);
  });

  it('keeps an archived session out, and one the link listed greyed', () => {
    const l = lab();
    l.copy(S1, { open: ['q1'], archived: true });
    l.offline();
    expect(l.shows()).toEqual({});
    const m = lab();
    m.snapshot(asked(S1, 'q1'));
    m.word(S1, { mark: markOf(3), open: ['q1'], heard: ['q1'] });
    m.copy(S1, { open: ['q1'], archived: true });
    m.offline();
    expect(m.shows()).toEqual({ [S1]: `(${q(S1, 'q1')})` });
  });
});

describe('the Dock’s badge', () => {
  it('counts a session of an offline Mac while something on it can be answered, and not for what cannot', () => {
    const l = lab();
    const badge = vi.fn();
    const stop = startNotifier(
      { allAttention: () => new Map(), digests: () => [], attention: () => [], record: () => null, project: () => null, triage: () => null, on: () => () => {} } as unknown as NotifierView,
      { port: { notify: vi.fn(), badge, focus: vi.fn() }, isFocused: () => true, isViewing: () => false, navigate: () => {}, failure: () => {}, settings: () => ({ notifications: { enabled: false, kinds: {} } }), emit: vi.fn(), remote: l.attention } as unknown as NotifierDeps,
    );
    l.snapshot(permission(S1), asked(S1, 'q1'), permission(S2));
    l.copy(S1, { open: ['q1'] });
    expect(badge).toHaveBeenLastCalledWith(null, 2);
    l.offline();
    expect(badge).toHaveBeenLastCalledWith(null, 1);
    l.press('press-0001', S1, [answer('q1')]);
    expect(badge).toHaveBeenLastCalledWith(null, 0);
    stop();
  });
});

describe('an answer under way', () => {
  it('takes its question out of the list until it is refused, which puts it back', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'), asked(S1, 'q2'));
    l.copy(S1, { open: ['q1', 'q2'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    l.settle('press-0001', { state: 'handed' });
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    l.settle('press-0001', { state: 'answered', key: 'press-0001', at: T, refusal: 'too-old' });
    expect(l.shows()).toEqual({ [S1]: `${q(S1, 'q1')} ${q(S1, 'q2')}` });
    // one whose arrival is not known is the owner's to send again: it waits
    l.press('press-0002', S1, [answer('q1', 'line-q1-0002')], { state: 'unknown' });
    expect(l.shows()).toEqual({ [S1]: `${q(S1, 'q1')} ${q(S1, 'q2')}` });
  });

  it('puts it back once the Mac’s link ended the press, though the hub still holds it', () => {
    const l = lab();
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')], { state: 'handed' });
    expect(l.shows()).toEqual({});
    l.store.acts = l.store.acts.map((act) => ({ ...act, over: true as const }));
    l.tell();
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
  });

  it('keeps it out once the line is in the record, until the copy has moved past it', () => {
    const l = lab();
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    l.settle('press-0001', appended('press-0001'));
    expect(l.shows()).toEqual({}); // the copy still lists it
    l.copy(S1, { open: [], mark: markOf(3, 90), newest: 'q1' });
    expect(l.shows()).toEqual({});
    l.copy(S1, { open: ['q1'], mark: markOf(3, 150) }); // taken back elsewhere: it waits again
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
  });

  it('returns with its question where the line was judged too late or stale', () => {
    const l = lab();
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    l.settle('press-0001', appended('press-0001', { 'line-q1-0001': { verdict: 'stale' } }));
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
  });
});

describe('the Mac back', () => {
  it('gives everything to the link at its first snapshot, and not when the socket opens', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1', 'q2'], mark: markOf(4) });
    l.word(S1, { mark: markOf(3), open: ['q1'], heard: ['q1'] });
    l.offline();
    l.link.set('up');
    expect(l.shows()).toEqual({ [S1]: `${q(S1, 'q1')} ${q(S1, 'q2')}` });
    l.snapshot(asked(S1, 'q2'));
    expect(l.said.at(-1)!.payload).toEqual({ machine: MINI, items: [asked(S1, 'q2')], greyed: false, reported: true });
    expect(l.stored()).toEqual([]);
  });

  it('keeps the store’s sheet while a Send has no receipt, its question in no list; the receipt gives it back, still in no list until the link has heard', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'), asked(S1, 'q2'));
    l.copy(S1, { open: ['q1', 'q2'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    l.back(asked(S1, 'q1'), asked(S1, 'q2'));
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    expect(l.stored()).toEqual([S1]);
    l.settle('press-0001', appended('press-0001'));
    expect(l.stored()).toEqual([]);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') }); // the link lists it still
    l.change(S1, [asked(S1, 'q2')]);
    l.change(S1, [asked(S1, 'q1'), asked(S1, 'q2')]); // taken back at the Mac: the link's word stands from here
    expect(l.shows()).toEqual({ [S1]: `${q(S1, 'q1')} ${q(S1, 'q2')}` });
  });

  it.each(['waiting', 'handed'] as const)('a minute after, a press only %s gives its sheet and its question back to the link', async (state) => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')], { state });
    l.back(asked(S1, 'q1'));
    vi.advanceTimersByTime(RETURN_HOLD_MS - 1);
    expect(l.shows()).toEqual({});
    expect(l.stored()).toEqual([S1]);
    expect(l.store.cancelled).toEqual([]);
    vi.advanceTimersByTime(2);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
    expect(l.stored()).toEqual([]);
    expect(l.said.at(-1)!.payload).toEqual({ machine: MINI, items: [asked(S1, 'q1')], greyed: false, reported: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(l.store.cancelled).toEqual(state === 'waiting' ? ['press-0001'] : []);
  });

  it('leaves a press of take backs alone at the hub: what it withdraws must not be done when it arrives', async () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [{ v: 1, key: 'line-back-0001', kind: 'retract', target: 'line-q1-0001' }]);
    l.back(asked(S1, 'q1'));
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS + 2);
    expect(l.stored()).toEqual([]);
    expect(l.store.cancelled).toEqual([]);
  });

  it('leaves an edit at the hub as well: cancelled, the answer it took back would stand', async () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [{ v: 1, key: 'line-back-0001', kind: 'retract', target: 'line-q1-0001' }, answer('q1', 'line-q1-0002')]);
    l.back(asked(S1, 'q1'));
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS + 2);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
    expect(l.stored()).toEqual([]);
    expect(l.store.cancelled).toEqual([]);
  });

  it('keeps an answer of an earlier run at the hub while the app starts: neither the link nor the copy has spoken yet', async () => {
    const l = lab();
    l.store.indexed = false;
    l.store.on = false;
    l.press('press-0001', S1, [answer('q1')]);
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS + 2); // the link still connects
    expect(l.store.cancelled).toEqual([]);
    l.back(asked(S1, 'q1'));
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS - 1_000);
    expect(l.store.cancelled).toEqual([]);
    l.store.indexed = true;
    l.store.on = true;
    l.copy(S1, { open: ['q1'] });
    expect(l.stored()).toEqual([S1]);
    expect(l.shows()).toEqual({}); // under way
    l.settle('press-0001', appended('press-0001'));
    expect(l.stored()).toEqual([]);
    expect(l.store.cancelled).toEqual([]);
  });

  it('counts the minute from its last return: a short drop of the link begins it anew', async () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    l.back(asked(S1, 'q1'));
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS - 5_000);
    l.link.set('down', null);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(l.stored()).toEqual([S1]);
    expect(l.store.cancelled).toEqual([]);
    l.link.set('up');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(l.stored()).toEqual([S1]); // the socket alone is not the Mac back
    l.snapshot(asked(S1, 'q1'));
    await vi.advanceTimersByTimeAsync(RETURN_HOLD_MS - 1);
    expect(l.stored()).toEqual([S1]);
    expect(l.store.cancelled).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(l.stored()).toEqual([]);
    expect(l.store.cancelled).toEqual(['press-0001']);
  });

  it('gives it back at once where the Mac does not list questions among what it sends', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'));
    l.copy(S1, { open: ['q1'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')], { state: 'handed' });
    l.store.on = false;
    l.back(asked(S1, 'q1'));
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q1') });
    expect(l.stored()).toEqual([]);
  });

  it('does not let a hub that is down hold the sheet of an awake Mac past the minute, nor past the receipt', () => {
    const l = lab();
    l.snapshot(asked(S1, 'q1'), asked(S1, 'q2'));
    l.copy(S1, { open: ['q1', 'q2'] });
    l.offline();
    l.press('press-0001', S1, [answer('q1')]);
    l.settle('press-0001', appended('press-0001')); // queued for a stopped session: no verdict until it runs
    l.store.state = { state: 'down', cause: 'unreachable', since: T };
    l.back(asked(S1, 'q2'));
    expect(l.stored()).toEqual([]);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    // and one the hub can say nothing more of
    l.press('press-0002', S1, [answer('q2')]);
    expect(l.stored()).toEqual([S1]);
    vi.advanceTimersByTime(RETURN_HOLD_MS + 1);
    expect(l.stored()).toEqual([]);
    expect(l.shows()).toEqual({ [S1]: q(S1, 'q2') });
    expect(l.store.cancelled).toEqual([]); // asked of the hub once it answers
    l.store.state = { state: 'up' };
    l.tell();
    expect(l.store.cancelled).toEqual(['press-0002']);
  });
});
