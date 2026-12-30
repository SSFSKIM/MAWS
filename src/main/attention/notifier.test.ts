import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { Settings } from '@shared/ipc/schema';
import { digest, item, project, record } from '../../../test/support/builders';
import { COVERS_NOTHING } from '@shared/triage/state';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { ClientPort, NotifyEvent, NotifyRequest } from '@shared/client/port';

// A stand-in for the client port's notifications, badge and focus: records every notification asked for, and lets a
// test fire the events the port relays, by Electron's names for them.
const os = {
  supported: true,
  instances: [] as FakeNotification[],
  badge: vi.fn<ClientPort['badge']>(),
  focus: vi.fn<ClientPort['focus']>(),
};
class FakeNotification {
  shown = 1;
  close = vi.fn();
  constructor(readonly options: NotifyRequest, private readonly onEvent: (event: NotifyEvent) => void) {}
  fire(event: string, ...args: unknown[]) {
    const kinds: Record<string, () => NotifyEvent> = {
      show: () => ({ kind: 'shown' }), failed: () => ({ kind: 'failed', error: args[0] as string }), click: () => ({ kind: 'clicked' }),
      reply: () => ({ kind: 'replied', text: args[0] as string }), action: () => ({ kind: 'action', index: args[0] as number }), close: () => ({ kind: 'closed' }),
    };
    this.onEvent(kinds[event]!());
  }
}
const port: Pick<ClientPort, 'notify' | 'badge' | 'focus'> = {
  notify: (_client, request, onEvent) => {
    if (!os.supported) return { unsupported: 'notifications are not supported' };
    const notification = new FakeNotification(request, onEvent);
    os.instances.push(notification);
    return notification;
  },
  badge: (client, count) => os.badge(client, count),
  focus: (client, mode) => os.focus(client, mode),
};
const bounces = () => os.focus.mock.calls.filter(([, mode]) => mode === 'request');
const brought = () => os.focus.mock.calls.filter(([, mode]) => mode === 'bring');

import { fakeSpineView, type FakeSpineView } from '../../../test/support/fake-spine-view';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { UNSAID, type SummaryParts } from '@shared/sessions/summary';
import type { SummariesChange } from '../lane-b/remote-summaries';
import { createRemoteAttention, type RemoteAttentionChange } from '../lane-b/remote-attention';
import { FakeLink } from '../../../test/lane-b/fake-link';
import { createRemoteQuestions, type RemoteQuestions } from './remote-questions';
import { notificationActions, type NotificationActions } from './actions';
import type { HostDispatch } from '../ipc/router';
import { startNotifier } from './notifier';

const CHARTER = 'app-charter' as AppSessionId;
const LOOSE = 'app-loose' as AppSessionId;
const T = '2026-09-28T10:00:00Z';
const SETTINGS: Settings = SETTINGS_DEFAULTS_V21;

// P5 O3-C (reader R1): the notifier reads the spine through its view alone
// `dispatch`: the engine host's answers, read by main's own notification actions over this view (UX wave U1a §H)
function harness(opts: { focused?: boolean; settings?: Settings; before?: (v: FakeSpineView) => void; actions?: NotificationActions; dispatch?: HostDispatch; remote?: FakeRemote; questions?: RemoteQuestions; mine?: boolean } = {}) {
  const view = fakeSpineView({
    projects: [project('maws', 0, { name: 'MAWS' })],
    records: [record(CHARTER, { projectId: 'maws' as never, title: { text: 'Charter + research', source: 'user' } }), record(LOOSE, { title: { text: 'Terminal workflow notes', source: 'user' } })],
  });
  opts.before?.(view);
  const state = { viewing: null as AppSessionId | null, focused: opts.focused ?? false, settings: opts.settings ?? SETTINGS, clock: Date.parse(STARTED) };
  const emit = vi.fn(() => true);
  const emitFrom = vi.fn(() => true);
  const navigate = vi.fn();
  const failure = vi.fn();
  const remote = opts.remote === undefined ? {} : { remote: opts.remote.view, emitFrom, remoteTitle: (machine: MachineRef, app: string) => opts.remote!.titles.get(`${machine}/${app}`) ?? null, now: () => state.clock, ...(opts.questions !== undefined && { remoteQuestions: opts.questions }) };
  const turns = new Set<(change: SummariesChange) => void>();
  const actions = opts.actions ?? (opts.dispatch === undefined ? undefined : notificationActions({ local: 'LocalMachineRef0000000' as MachineRef, dispatch: opts.dispatch, view, intents: { begin: ({ id }) => ({ id, joined: false, press: 1 }), end: () => {}, send: (_id, _press, name, input) => opts.dispatch!('engine-host', name, input) } }));
  const stop = startNotifier(view, { port, actions, failure, isFocused: () => state.focused, isViewing: (id) => state.focused && state.viewing === id, navigate, settings: () => state.settings, emit, ...remote, remoteTurns: { onChange: (listener) => (turns.add(listener), () => void turns.delete(listener)) }, isMine: () => opts.mine ?? true });
  const set = (appSessionId: AppSessionId, items: AttentionItem[], silent: AttentionItem['id'][] = []) => view.setAttention(appSessionId, items, silent);
  const said = new Map<string, SummaryParts>();
  /** RW10 G3: what another machine's session says of itself now, over what it said last. */
  const summary = (app: string, over: Partial<SummaryParts>, opening = false) => {
    const was = said.get(app) ?? null;
    const is = { ...(was ?? { ...UNSAID, holder: 'self' }), ...over };
    said.set(app, is);
    for (const listener of turns) listener({ machine: MINI, opening, moved: [{ app, was, is }] });
  };
  return { view, state, emit, emitFrom, navigate, failure, stop, set, summary };
}

// P5 O7 M6: other machines' attention as remote lane B's feeds hold it (src/main/lane-b/remote-attention.ts)
const MINI = 'MiniMachineRef00000000' as MachineRef;
const STARTED = '2026-09-28T09:00:00Z'; // the notifier's start, by this Mac's clock
type FakeRemote = ReturnType<typeof fakeRemote>;
function fakeRemote() {
  // the question sheet's C6.2 (§Q1): `silent`, the ids the machine holds silent, and `unplaced`, the items held back for want
  // of a row; empty unless a case says otherwise
  const machines = new Map<MachineRef, { machine: MachineRef; name: string; greyed: boolean; sessions: Map<string, AttentionItem[]>; silent: Set<string>; unplaced: AttentionItem[]; listed: boolean }>();
  const listeners = new Set<(change: RemoteAttentionChange) => void>();
  const tell = (change: RemoteAttentionChange) => listeners.forEach((listener) => listener(change));
  const held = (machine: MachineRef) => machines.get(machine) ?? machines.set(machine, { machine, name: 'mini', greyed: false, sessions: new Map(), silent: new Set(), unplaced: [], listed: false }).get(machine)!;
  return {
    titles: new Map<string, string>(),
    view: {
      machines: () => [...machines.values()],
      machine: (machine: MachineRef) => machines.get(machine) ?? null,
      onChange: (listener: (change: RemoteAttentionChange) => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    },
    /**
     * A feed's snapshot: the machine's items whole, no longer greyed. C6.2: `silent` given, a body in the listed shape and
     * those it holds silent; else today's shape.
     */
    snapshot(items: AttentionItem[], machine = MINI, silent?: readonly string[]) {
      const m = held(machine);
      m.greyed = false;
      m.silent = new Set(silent ?? []);
      m.listed = silent !== undefined;
      m.sessions = new Map();
      for (const i of items) m.sessions.set(i.appSessionId, [...(m.sessions.get(i.appSessionId) ?? []), i]);
      tell({ machine, kind: 'snapshot' });
    },
    /** A feed's change of one session; C6.2: `silent`, the ids of it the machine holds silent. */
    session(app: string, items: AttentionItem[], machine = MINI, silent: readonly string[] = []) {
      const m = held(machine);
      for (const id of silent) m.silent.add(id);
      if (items.length > 0) m.sessions.set(app, items);
      else m.sessions.delete(app);
      tell({ machine, kind: 'session', app });
    },
    grey(machine = MINI) {
      held(machine).greyed = true;
      tell({ machine, kind: 'greyed' });
    },
    gone(machine = MINI) {
      machines.delete(machine);
      tell({ machine, kind: 'gone' });
    },
  };
}

const posted = () => os.instances;
const emitted = (emit: ReturnType<typeof vi.fn>, name: string) => emit.mock.calls.filter(([n]) => n === name).map(([, payload]) => payload);

beforeEach(() => {
  os.instances = [];
  os.supported = true;
  os.badge.mockClear();
  os.focus.mockClear();
  vi.restoreAllMocks();
});

describe('notifier fires once per item when unfocused', () => {
  it('posts a new pending permission item while the window is unfocused, titled with the project and the session', () => {
    const h = harness();
    const read = item(CHARTER, 'permission', T, { summary: 'Read docs/charter.md' });
    h.set(CHARTER, [read]);
    expect(posted()).toHaveLength(1);
    expect(posted()[0].options).toEqual({ title: 'MAWS · Charter + research', body: 'Read docs/charter.md', silent: true });
    expect(posted()[0].shown).toBe(1);
  });

  it('titles a session with no project by its title alone, and plays the sound when asked', () => {
    const h = harness({ settings: { ...SETTINGS, notifications: { ...SETTINGS.notifications, sound: true } } });
    h.set(LOOSE, [item(LOOSE, 'question', T)]);
    expect(posted()[0].options).toMatchObject({ title: 'Terminal workflow notes', silent: false });
  });

  it('never posts twice for the same id, though its session list is sent again', () => {
    const h = harness();
    const first = item(CHARTER, 'permission', T);
    h.set(CHARTER, [first]);
    h.set(CHARTER, [first]);
    h.set(CHARTER, [first, item(CHARTER, 'question', '2026-09-28T10:01:00Z')]);
    expect(posted()).toHaveLength(2);
  });

  it('does not post for a held peer message, an item first seen delivered, or with notifications off', () => {
    const h = harness();
    h.set(CHARTER, [item(CHARTER, 'held_peer_message', T)]);
    h.set(LOOSE, [item(LOOSE, 'permission', T, { state: 'delivered' })]);
    expect(posted()).toHaveLength(0);
    const off = harness({ settings: { ...SETTINGS, notifications: { ...SETTINGS.notifications, enabled: false } } });
    off.set(CHARTER, [item(CHARTER, 'plan', T)]);
    expect(posted()).toHaveLength(0);
  });

  it('with C11’s notifications.kinds, posts only for a group that is on (approvals, questions, plan reviews, errors)', () => {
    const kinds = { turnFinished: true, approvals: false, questions: true, planReviews: false, errors: true, heldPeerMessages: true, asyncInput: true, essential: true /* P2-C */ };
    const settings: Settings = { ...SETTINGS, notifications: { ...SETTINGS.notifications, kinds } };
    const h = harness({ settings });
    const at = (n: number) => `2026-09-28T10:0${n}:00Z`;
    h.set(CHARTER, [
      item(CHARTER, 'permission', at(0)), item(CHARTER, 'dialog', at(1)), item(CHARTER, 'elicitation', at(2)),
      item(CHARTER, 'question', at(3)), item(CHARTER, 'plan', at(4)),
      item(CHARTER, 'error', at(5)), item(CHARTER, 'interrupted', at(6)), item(CHARTER, 'auto_mode_unavailable', at(7)),
    ]);
    expect(posted().map((n) => n.options.body)).toEqual([
      `question for ${CHARTER}`, `error for ${CHARTER}`, `interrupted for ${CHARTER}`, `auto_mode_unavailable for ${CHARTER}`,
    ]);
    // A held peer message is not actionable, so its flag being on changes nothing today.
    h.set(LOOSE, [item(LOOSE, 'held_peer_message', T)]);
    expect(posted()).toHaveLength(4);
  });

  // P5 O3-C (O3 §7: the restored marks in band): an item the change marks silent is never announced, then or later
  it('never posts for an item its change marks silent (restored, or re-projected by the owner channel), though it is badged', () => {
    const h = harness();
    const restored = item(CHARTER, 'permission', T);
    h.set(CHARTER, [restored], [restored.id]);
    h.set(CHARTER, [restored, item(CHARTER, 'question', '2026-09-28T10:01:00Z')]);
    expect(posted().map((n) => n.options.body)).toEqual([`question for ${CHARTER}`]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
  });

  it('never posts for the items that were already waiting when it started', () => {
    const waiting = item(CHARTER, 'permission', T);
    const h = harness({ before: (v) => v.setAttention(CHARTER, [waiting]) });
    h.set(CHARTER, [waiting, item(CHARTER, 'question', '2026-09-28T10:01:00Z')]);
    expect(posted().map((n) => n.options.body)).toEqual([`question for ${CHARTER}`]);
  });

  it('switches to the fallback on the first failure: that item and every later one bounce the dock and report fallback', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = harness();
    const first = item(CHARTER, 'permission', T);
    h.set(CHARTER, [first]);
    posted()[0].fire('failed', 'Notifications are not allowed for this application');
    const next = item(LOOSE, 'question', T);
    h.set(LOOSE, [next]);
    expect(posted()).toHaveLength(1); // the second never reached Notification
    expect(bounces()).toEqual([[null, 'request'], [null, 'request']]);
    expect(emitted(h.emit, 'attention.notified')).toEqual([
      { appSessionId: CHARTER, attentionId: first.id, delivery: 'fallback', at: expect.any(String) },
      { appSessionId: LOOSE, attentionId: next.id, delivery: 'fallback', at: expect.any(String) },
    ]);
  });

  it('uses the fallback when the port says notifications are not supported', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    os.supported = false;
    const h = harness();
    h.set(CHARTER, [item(CHARTER, 'permission', T)]);
    expect(posted()).toHaveLength(0);
    expect(bounces()).toHaveLength(1);
    expect(emitted(h.emit, 'attention.notified')).toMatchObject([{ delivery: 'fallback' }]);
  });

  it('a click focuses the window and hands the navigation to the relay, which emits or queues it', () => {
    const h = harness();
    const read = item(CHARTER, 'permission', T);
    h.set(CHARTER, [read]);
    posted()[0].fire('click');
    expect(brought()).toEqual([[null, 'bring']]);
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith({ appSessionId: CHARTER, attentionId: read.id, source: 'notification' });
    expect(emitted(h.emit, 'attention.navigate')).toEqual([]); // never emitted around the relay
  });
});

describe('dock badge', () => {
  it('counts the tier-1 Needs-you sessions whatever the focus, and clears at zero', () => {
    const waiting = item(CHARTER, 'permission', T);
    const h = harness({ focused: true, before: (v) => v.setAttention(CHARTER, [waiting]) });
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.set(LOOSE, [item(LOOSE, 'question', T), item(LOOSE, 'plan', T)]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 2);
    h.set(LOOSE, [item(LOOSE, 'held_peer_message', T)]); // tier 2 only
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.set(CHARTER, [{ ...waiting, state: 'confirmed' }]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
  });

  it('leaves out archived sessions and sessions with no record', () => {
    const h = harness();
    h.view.putRecord(record(CHARTER, { archived: true }));
    h.set(CHARTER, [item(CHARTER, 'permission', T)]);
    h.set('app-unknown' as AppSessionId, [item('app-unknown', 'permission', T)]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    expect(posted()).toHaveLength(0); // neither is in Needs you, so neither is announced
  });
});

 describe('per-session notifications', () => {
  it('uses an in-app notice for another session, suppressing only the focused session', () => {
    const h = harness({ focused: true });
    h.state.viewing = LOOSE;
    h.set(CHARTER, [item(CHARTER, 'question', T)]);
    h.set(LOOSE, [item(LOOSE, 'question', T)]);
    expect(posted()).toHaveLength(0);
    expect(emitted(h.emit, 'attention.notified')).toMatchObject([{ appSessionId: CHARTER, delivery: 'in-app' }]);
  });
  it('announces a new completed turn once, not a restored idle digest', () => {
    const h = harness();
    h.view.putDigest(digest(CHARTER, { lastTurnEndedAt: T }));
    expect(posted()).toHaveLength(0);
    h.view.putDigest(digest(CHARTER, { phase: 'working', turnStartedAt: T }));
    const done = digest(CHARTER, { turnStartedAt: T, lastTurnEndedAt: '2026-09-28T10:01:00Z', lastAssistantLine: 'All tests pass.' });
    h.view.putDigest(done);
    h.view.putDigest(done);
    expect(posted()).toHaveLength(1);
    expect(posted()[0].options.body).toBe('All tests pass.');
  });

  // The digest comes from the running session, and what it said from its transcript, read a moment later
  describe('of a completed session, told before its transcript is read', () => {
    const END = '2026-09-28T10:01:00Z';
    const person = (over: Partial<NonNullable<SessionRecord['person']>> = {}) => record(CHARTER, { person: { v: 1, promptAt: null, presentAt: null, addressed: null, error: null, unsure: null, script: false, ...over } });
    const finished = () => {
      const h = harness();
      h.view.putRecord(person());
      h.view.putTriage(CHARTER, { state: 'completed', until: null, at: STARTED, covers: COVERS_NOTHING });
      h.view.putDigest(digest(CHARTER, { phase: 'working', turnStartedAt: T }));
      h.view.putDigest(digest(CHARTER, { turnStartedAt: T, lastTurnEndedAt: END, lastAssistantLine: 'All tests pass.' }));
      expect(posted()).toHaveLength(0);
      return h;
    };

    it('announces the turn once its reply to the person is read', () => {
      const h = finished();
      h.view.putRecord(person()); // its title, say
      expect(posted()).toHaveLength(0);
      const read = person({ addressed: { at: END, uuid: 'm' as never } });
      h.view.putRecord(read);
      h.view.putRecord(read);
      expect(posted().map((n) => n.options.body)).toEqual(['All tests pass.']);
    });

    it('says nothing of it when the person took the session back themselves', () => {
      const h = finished();
      h.view.putTriage(CHARTER, { state: 'open', until: null, at: END, covers: COVERS_NOTHING });
      h.view.putRecord(person({ addressed: { at: END, uuid: 'm' as never } }));
      expect(posted()).toHaveLength(0);
    });

    it('says nothing of it once another turn runs, or long after', () => {
      const next = finished();
      next.view.putDigest(digest(CHARTER, { phase: 'working', turnStartedAt: END, lastTurnEndedAt: END }));
      next.view.putRecord(person({ addressed: { at: END, uuid: 'm' as never } }));
      expect(posted()).toHaveLength(0);
      const late = finished();
      const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
      late.view.putRecord(person({ addressed: { at: END, uuid: 'm' as never } }));
      later.mockRestore();
      expect(posted()).toHaveLength(0);
    });
  });

  // The attention sidebar: a session put away is quiet about its finished turns, and as loud as any about a wait
  it.each([
    ['snoozed', { state: 'snoozed', until: null }, 0],
    ['snoozed, its time past', { state: 'snoozed', until: T }, 1],
  ] as const)('of a session %s', (_, triage, turns) => {
    const h = harness();
    h.view.putTriage(CHARTER, { ...triage, at: '2026-09-28T09:00:00Z', covers: COVERS_NOTHING });
    h.view.putDigest(digest(CHARTER, { phase: 'working', turnStartedAt: T }));
    h.view.putDigest(digest(CHARTER, { turnStartedAt: T, lastTurnEndedAt: '2026-09-28T10:01:00Z' }));
    expect(posted()).toHaveLength(turns);
    h.set(CHARTER, [item(CHARTER, 'permission', '2026-09-28T10:02:00Z')]);
    expect(posted()).toHaveLength(turns + 1);
  });
 });

// UC-1 (A17): the dock badge and the notifications read the one predicate: an answered request is not counted, its banner
// closes at the answer, and its Allow once takes no action.
describe('an answered request', () => {
  it('is not counted in the badge, here or from another machine, and its banner closes at the answer', () => {
    const r = fakeRemote();
    const h = harness({ remote: r });
    const request = item(CHARTER, 'permission', T);
    h.set(CHARTER, [request]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.set(CHARTER, [{ ...request, state: 'delivered' }]);
    expect(posted()[0].close).toHaveBeenCalledOnce();
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    const remote = item('app-mini', 'permission', T);
    r.session('app-mini', [remote]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    r.session('app-mini', [{ ...remote, state: 'delivered' }]);
    expect(posted()[1].close).toHaveBeenCalledOnce();
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
  });
});

// UX wave U1a §H (M6, A14): a permission's notification carries what the one rule admits for the request it reads, in the
// order Allow once, Deny; a short command is its body; each button's index reaches its own act, read again at the press.
describe('a permission’s notification buttons', () => {
  const ev = (toolName: string, input: Record<string, unknown>) => ({ id: 'ev-x', kind: 'permission.requested', requestId: 'req-x', toolName, input });
  const READ = ev('Read', { file_path: '/w/notes.txt' });
  const SHORT = ev('Bash', { command: 'make build' });
  const EDIT = ev('Edit', { file_path: '/w/a.ts', old_string: 'a', new_string: 'b' });
  // the engine host: the request as it now stands, and every answer delivered
  const host = (event: unknown) =>
    vi.fn<(owner: string, name: string, input?: unknown) => Promise<unknown>>(async (_owner, name) => (name === 'session.pendingRequest' ? { ok: true, value: { event } } : { ok: true, value: { outcome: 'delivered' } }));
  const answers = (dispatch: ReturnType<typeof host>) => dispatch.mock.calls.filter(([, name]) => name === 'session.answer').map(([, , input]) => (input as { answer: unknown }).answer);
  const raise = async (event: unknown) => {
    const dispatch = host(event);
    const h = harness({ dispatch: dispatch as unknown as HostDispatch });
    const request = item(CHARTER, 'permission', T);
    h.set(CHARTER, [request]);
    await vi.waitFor(() => expect(posted()).toHaveLength(1));
    return { h, dispatch, request, banner: posted()[0]! };
  };
  const ALLOW = { kind: 'permission', decision: 'allow', scope: 'once' };
  const DENY = { kind: 'permission', decision: 'deny' };

  it.each([
    ['a short command', SHORT, ['Allow once', 'Deny'], 'make build'],
    ['an edit', EDIT, ['Deny'], 'permission for app-charter'],
  ])('sends %s its buttons and its body', async (_, event, actions, body) => {
    const { banner } = await raise(event);
    expect(banner.options.actions).toEqual(actions);
    expect(banner.options.body).toBe(body);
  });

  it('with Allow once and Deny, index 0 allows once and index 1 denies, each once', async () => {
    const first = await raise(READ);
    first.banner.fire('action', 0);
    await vi.waitFor(() => expect(answers(first.dispatch)).toEqual([ALLOW]));
    first.h.stop();
    os.instances = [];
    const second = await raise(SHORT);
    second.banner.fire('action', 1);
    await vi.waitFor(() => expect(answers(second.dispatch)).toEqual([DENY]));
  });

  it('with Deny alone, index 0 denies and no other index acts', async () => {
    const { banner, dispatch } = await raise(EDIT);
    banner.fire('action', 1);
    banner.fire('action', 0);
    await vi.waitFor(() => expect(answers(dispatch)).toEqual([DENY]));
  });

  it('a press after the request was answered elsewhere answers nothing, opens the session and says so', async () => {
    const { h, dispatch, request, banner } = await raise(READ);
    h.set(CHARTER, []); // answered in the pane: the banner closes, and a press may still arrive
    expect(banner.close).toHaveBeenCalledOnce();
    banner.fire('action', 1);
    await vi.waitFor(() => expect(h.failure).toHaveBeenCalledOnce());
    expect(answers(dispatch)).toEqual([]);
    expect(brought()).toEqual([[null, 'bring']]);
    expect(h.navigate).toHaveBeenCalledWith({ appSessionId: CHARTER, attentionId: request.id, source: 'notification' });
  });

  it('posts the notification with no button when the request cannot be read', async () => {
    const dispatch = vi.fn(async () => ({ ok: false, error: { code: 'internal', message: 'no host' } }));
    const h = harness({ dispatch: dispatch as unknown as HostDispatch });
    h.set(CHARTER, [item(CHARTER, 'permission', T)]);
    await vi.waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.options.actions).toBeUndefined();
    expect(posted()[0]!.options.body).toBe('permission for app-charter');
  });
});

// P5 O9 M6 (the owner's Q5): a terminal session's prompt shows in the terminal the owner may be looking at, so its items
// join Needs you and the dock badge, with a toast while MAWS is focused, but raise no system notification and no bounce.
describe('a terminal session’s requests', () => {
  const TERMINAL = 'app-terminal' as AppSessionId;
  const held = (v: FakeSpineView) => v.putRecord(record(TERMINAL, { title: { text: 'In the terminal', source: 'user' }, holder: { kind: 'terminal', pid: 4242 } }));
  // a request its bridge raised: the lane A list's item (src/services/lane-a/attention.ts)
  const raised = (kind: 'permission' | 'question', request: string) => item(TERMINAL, kind, T, { id: `lane-a:eng-1:${request}` as AttentionItem['id'] });

  it('post no notification and bounce nothing while unfocused, and still count in the badge', () => {
    const h = harness({ before: held });
    h.set(TERMINAL, [raised('permission', 'toolu_1')]);
    expect(posted()).toHaveLength(0);
    expect(bounces()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    os.supported = false; // nor the fallback's bounce where OS notifications are unavailable
    h.set(TERMINAL, [raised('permission', 'toolu_1'), raised('question', 'toolu_2')]);
    expect(bounces()).toHaveLength(0);
  });

  it('silence only the prompts the terminal shows: its session’s other items notify as any session’s', () => {
    const h = harness({ before: held });
    h.set(TERMINAL, [item(TERMINAL, 'async_input', T)]);
    expect(posted()).toHaveLength(1);
  });
});

// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H, S11): a sheet
// question's item is told in-app only, as a terminal's prompts are, and once per call: the questions of one call make
// one notice, a revise none.
describe('a session’s sheet questions', () => {
  const TERMINAL = 'app-terminal' as AppSessionId;
  const SESSION = '5eed0000-0000-4000-8000-000000000042';
  const held = (v: FakeSpineView) => v.putRecord(record(TERMINAL, { title: { text: 'In the terminal', source: 'user' }, holder: { kind: 'terminal', pid: 4242 } }));
  const asked = (question: string, call: string) =>
    item(TERMINAL, 'async_input', T, { id: `sheet:${SESSION}:${question}` as AttentionItem['id'], request: { requestId: question as never, toolUseId: call as never, taskId: null, agentId: null } });
  const call = (from: number, to: number, id: string) => Array.from({ length: to - from + 1 }, (_, i) => asked(`q${from + i}`, id));

  it('a call of eight questions makes one in-app notice; a revise, a question back after its answer was taken back, none; the next call one', () => {
    const h = harness({ focused: true, before: held });
    h.set(TERMINAL, call(1, 8, 'toolu_call_1'));
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(1);
    h.set(TERMINAL, [...call(1, 7, 'toolu_call_1'), asked('q8', 'toolu_call_2')]); // q8 revised by a second call
    h.set(TERMINAL, call(1, 7, 'toolu_call_1')); // q8 answered (queued)
    h.set(TERMINAL, [...call(1, 7, 'toolu_call_1'), asked('q8', 'toolu_call_2')]); // and taken back
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(1);
    h.set(TERMINAL, [...call(1, 8, 'toolu_call_1'), ...call(9, 10, 'toolu_call_3')]);
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(2);
  });

  it('is never told to the system: no notification and no bounce while unfocused; counted in the badge', () => {
    const h = harness({ before: held });
    h.set(TERMINAL, call(1, 3, 'toolu_call_1'));
    expect(posted()).toHaveLength(0);
    expect(bounces()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    os.supported = false;
    h.set(TERMINAL, call(1, 4, 'toolu_call_1'));
    expect(bounces()).toHaveLength(0);
  });

  it('a question already open when the notifier started is not told, nor another of its call', () => {
    const h = harness({ focused: true, before: (v) => (held(v), v.setAttention(TERMINAL, [asked('q1', 'toolu_call_1')], [])) });
    h.set(TERMINAL, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1')]);
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(0);
  });

  // The branch review of #890 (S3): on a cold start the sheet's first scan can finish after the notifier started; the
  // questions it found arrive silent, and their calls count as told, so another question of such a call is not told
  it('a question that arrives silent is not told, and its call counts as told', () => {
    const h = harness({ focused: true, before: held });
    h.set(TERMINAL, [asked('q1', 'toolu_call_1')], [`sheet:${SESSION}:q1` as AttentionItem['id']]);
    h.set(TERMINAL, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1')]);
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(0);
    h.set(TERMINAL, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1'), asked('q3', 'toolu_call_2')]);
    expect(emitted(h.emit, 'attention.notified')).toHaveLength(1);
  });
});

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F24): a MAWS-run session's
// sheet item, its session held by MAWS, is told as an asynchronous `ask`'s is: once per call, in the app while MAWS is
// focused, and by a system notification while it is not. A terminal's stays in-app only (above).
describe('a MAWS-run session’s sheet questions', () => {
  const RUN = 'app-maws-run' as AppSessionId;
  const SESSION = '5eed0000-0000-4000-8000-0000000000c5';
  const held = (v: FakeSpineView) => v.putRecord(record(RUN, { title: { text: 'Run by MAWS', source: 'user' } })); // holder `self`, the builder's
  const asked = (question: string, call: string) =>
    item(RUN, 'async_input', T, { id: `sheet:${SESSION}:${question}` as AttentionItem['id'], request: { requestId: question as never, toolUseId: call as never, taskId: null, agentId: null } });

  it('unfocused: one system notification per call, as an ask’s, counted in the badge; a revise none', () => {
    const h = harness({ before: held });
    h.set(RUN, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1'), asked('q3', 'toolu_call_1')]);
    expect(posted().map((n) => n.options)).toEqual([{ title: 'Run by MAWS', body: `async_input for ${RUN}`, silent: true }]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.set(RUN, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1'), asked('q3', 'toolu_call_2')]); // q3 revised by a second call
    expect(posted()).toHaveLength(1);
    h.set(RUN, [asked('q1', 'toolu_call_1'), asked('q2', 'toolu_call_1'), asked('q3', 'toolu_call_2'), asked('q4', 'toolu_call_3')]);
    expect(posted()).toHaveLength(2);
  });
});

// P5 O7 M6 ("Counting without a record"): an item of a session on another machine is raised as a local one is, once per
// item for the whole app (main raises it, not a window), keyed by its address; a greyed machine raises none and counts
// in no badge; a click opens the session on its machine.
describe('another machine’s items', () => {
  const REMOTE_APP = 'app-mini';
  const remoteItem = (kind: AttentionItem['kind'], at = T) => item(REMOTE_APP, kind, at);

  it('raises one notification per remote item, titled by its machine and row, however often its feed says it (a snapshot again after a reconnect, both windows unfocused)', () => {
    const r = fakeRemote();
    r.titles.set(`${MINI}/${REMOTE_APP}`, 'Nightly build');
    const h = harness({ remote: r });
    r.snapshot([]);
    const asked = remoteItem('permission');
    r.session(REMOTE_APP, [asked]);
    r.session(REMOTE_APP, [asked]);
    r.grey();
    r.snapshot([asked]); // the reconnect's snapshot
    expect(posted().map((n) => n.options)).toEqual([{ title: 'mini · Nightly build', body: `permission for ${REMOTE_APP}`, silent: true }]);
    posted()[0].fire('show');
    expect(emitted(h.emitFrom, 'attention.notified')).toEqual([]);
    expect(h.emitFrom.mock.calls).toEqual([[MINI, 'attention.notified', { appSessionId: REMOTE_APP, attentionId: asked.id, delivery: 'os', at: expect.any(String) }]]);
  });

  // RW10 G1: today's rule for this Mac's (above), for another machine's
  it('tells no terminal session’s prompt of another machine to the system, focused or not, and counts it in the badge', () => {
    const r = fakeRemote();
    const h = harness({ remote: r });
    r.snapshot([]);
    r.session('eng-9', [item('eng-9', 'permission', T, { id: 'lane-a:eng-9:toolu_1' as AttentionItem['id'] })]);
    expect(posted()).toHaveLength(0);
    expect(bounces()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    r.session('eng-9', []);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    expect(h).toBeDefined();
  });

  it('raises none for a greyed machine, counting its items in no badge, and none again for them at its next snapshot; a new item then is raised', () => {
    const r = fakeRemote();
    const h = harness({ remote: r });
    const held = remoteItem('permission', '2026-09-28T08:00:00Z'); // in the first snapshot at startup: silent, as a restored item
    r.snapshot([held]);
    expect(posted()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    r.grey();
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    const meanwhile = remoteItem('question');
    r.session(REMOTE_APP, [held, meanwhile]); // what a greyed machine still holds raises nothing
    r.view.machine(MINI)!.greyed = true;
    expect(posted()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    h.set(CHARTER, [item(CHARTER, 'permission', T)]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    const fresh = remoteItem('plan', '2026-09-28T10:05:00Z');
    r.snapshot([held, fresh]);
    expect(posted().map((n) => n.options.body)).toEqual([`permission for ${CHARTER}`, `plan for ${REMOTE_APP}`]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 2);
  });

  it('retracts a remote notification once its item is answered (here or on another device) or its machine leaves', () => {
    const r = fakeRemote();
    harness({ remote: r });
    const asked = remoteItem('permission');
    r.session(REMOTE_APP, [asked]);
    r.session(REMOTE_APP, []);
    expect(posted()[0].close).toHaveBeenCalledOnce();
    r.session('app-2', [item('app-2', 'question', T)]);
    r.gone();
    expect(posted()[1].close).toHaveBeenCalledOnce();
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
  });

  it('opens the session on its machine at a click: the navigation, with its bare ids, is the machine’s', () => {
    const r = fakeRemote();
    const h = harness({ remote: r });
    const asked = remoteItem('permission');
    r.session(REMOTE_APP, [asked]);
    posted()[0].fire('click');
    expect(brought()).toEqual([[null, 'bring']]);
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith({ appSessionId: REMOTE_APP, attentionId: asked.id, source: 'notification' }, MINI);
  });

  it('tells one in-app from the machine while MAWS is focused, and offers no reply or Allow once (no action crosses here)', () => {
    const r = fakeRemote();
    const actions = { offer: vi.fn(async () => ({ allowOnce: true, deny: true, body: null })), allow: vi.fn(), deny: vi.fn(), reply: vi.fn() } as unknown as NotificationActions;
    const h = harness({ remote: r, focused: true, actions });
    r.session(REMOTE_APP, [remoteItem('permission')]);
    expect(posted()).toHaveLength(0);
    expect(h.emitFrom.mock.calls).toMatchObject([[MINI, 'attention.notified', { appSessionId: REMOTE_APP, delivery: 'in-app' }]]);
    h.state.focused = false;
    r.session(REMOTE_APP, [remoteItem('permission'), remoteItem('question')]);
    expect(posted().map((n) => n.options)).toEqual([{ title: 'mini', body: `question for ${REMOTE_APP}`, silent: true }]);
    expect(actions.offer).not.toHaveBeenCalled();
  });

  // Fix wave 1: startup silence is this Mac's own clock, never the machine's `createdAt`
  it('silences a machine’s first snapshot at startup whatever its items’ clocks say, and raises every later item once whatever they say', () => {
    const r = fakeRemote();
    harness({ remote: r });
    const ahead = remoteItem('permission', '2026-09-28T10:00:00Z'); // a machine an hour ahead
    const behind = remoteItem('question', '2026-09-28T08:00:00Z'); // one an hour behind
    r.snapshot([ahead, behind]);
    expect(posted()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    const fresh = item('app-2', 'permission', '2026-09-28T08:00:01Z'); // raised now, stamped an hour behind
    r.session('app-2', [fresh]);
    const early = item('app-3', 'question', '2026-09-28T10:00:01Z'); // raised now, stamped an hour ahead
    r.session('app-3', [early]);
    expect(posted().map((n) => n.options.body)).toEqual(['permission for app-2', 'question for app-3']);
    r.snapshot([ahead, behind, fresh, early]); // a reconnect's snapshot re-announces nothing seen
    expect(posted()).toHaveLength(2);
  });

  it('raises the first snapshot’s items of a machine first reached after the startup window (unreachable at launch)', async () => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = fakeRemote();
    const h = harness({ remote: r });
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    r.snapshot([remoteItem('permission', '2026-09-28T08:00:00Z')]);
    expect(posted().map((n) => n.options.body)).toEqual([`permission for ${REMOTE_APP}`]);
  });
});

// The question sheet's C6.2 M1 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, Z8): silence is the
// machine's word, kept beside its items: an item the machine holds silent raises no notice, whenever its snapshot arrives
describe('another machine’s sheet questions', () => {
  /** What was told from a machine (`emitFrom`'s `attention.notified`), by item. */
  const told = (emitFrom: ReturnType<typeof vi.fn>) => emitFrom.mock.calls.filter(([, name]) => name === 'attention.notified').map(([, , payload]) => (payload as { attentionId: string }).attentionId);
  const ENGINE = '5eed0000-0000-4000-8000-0000000000b6';
  const sheetItem = (app: string, question: string, call: string) =>
    item(app, 'async_input', T, { id: `sheet:${ENGINE}:${question}` as AttentionItem['id'], sessionId: ENGINE as never, request: { requestId: question as never, toolUseId: call as never, taskId: null, agentId: null } });

  /** A store kept on a disk in memory, so a fresh notifier over it is the app started again (C6.2, Z8). */
  const disk = () => {
    let held: unknown;
    return { open: () => createRemoteQuestions({ load: () => held, save: (value) => ((held = structuredClone(value)), true) }), read: () => held };
  };
  /** The app started (again) over `d`'s store, past the quiet period, its window in front. */
  const run = async (d: ReturnType<typeof disk>) => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = fakeRemote();
    const h = harness({ remote: r, focused: true, questions: d.open() });
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    return { r, h };
  };
  const q = (n: number, call = `toolu_b6_${n}`) => sheetItem('app-b6', `q${n}`, call);

  it('B6 (restoring): a machine’s first snapshot within the quiet period raises nothing, and its questions are accounted for across a restart', async () => {
    const d = disk();
    const r = fakeRemote();
    const h = harness({ remote: r, focused: true, questions: d.open() });
    r.snapshot([q(1)], MINI, []); // within the quiet period, not silent
    expect(told(h.emitFrom)).toEqual([]);
    h.stop();
    const again = await run(d);
    again.r.snapshot([q(1)], MINI, []);
    expect(told(again.h.emitFrom)).toEqual([]);
  });

  it('meets a silent question at first contact quietly and counts its call as told; a question of another call is told once', async () => {
    const { r, h } = await run(disk());
    r.snapshot([q(1)], MINI, [q(1).id]);
    const q2 = q(2, 'toolu_b6_1'); // the same call: its call was told
    r.session('app-b6', [q(1), q2]);
    expect(told(h.emitFrom)).toEqual([]);
    r.session('app-b6', [q(1), q2, q(3)]);
    expect(told(h.emitFrom)).toEqual([q(3).id]);
  });

  it('the away case: a question asked while the app had no channel, found silent after the daemon started again, is told once at reconnect, and never again', async () => {
    const d = disk();
    const { r, h } = await run(d);
    r.snapshot([q(1)], MINI, []); // first contact past the quiet period, not silent: told
    r.session('app-b6', [q(1), q(2)]);
    expect(told(h.emitFrom)).toEqual([q(1).id, q(2).id]);
    r.grey();
    h.state.clock += 10 * 60_000;
    r.snapshot([q(1), q(2), q(3)], MINI, [q(1).id, q(2).id, q(3).id]); // the daemon's first scan holds all three silent
    expect(told(h.emitFrom)).toEqual([q(1).id, q(2).id, q(3).id]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    r.grey();
    r.snapshot([q(1), q(2), q(3)], MINI, [q(1).id, q(2).id, q(3).id]); // the daemon loads again
    expect(told(h.emitFrom)).toEqual([q(1).id, q(2).id, q(3).id]);
    h.stop();
    const again = await run(d); // the app starts again
    again.r.snapshot([q(1), q(2), q(3)], MINI, [q(1).id, q(2).id, q(3).id]);
    expect(told(again.h.emitFrom)).toEqual([]);
  });

  it('B6 (a take-back after a restart): a question whose answer was queued is not told again when it is taken back after the app started again; a fresh question of the session is', async () => {
    const d = disk();
    const first = await run(d);
    first.r.snapshot([q(1)], MINI, []);
    expect(told(first.h.emitFrom)).toEqual([q(1).id]);
    first.r.session('app-b6', []); // an answer queued: its item goes
    first.h.stop();
    const again = await run(d);
    again.r.snapshot([], MINI, []);
    again.r.session('app-b6', [q(1)]); // taken back on another surface: open again
    expect(told(again.h.emitFrom)).toEqual([]);
    again.r.session('app-b6', [q(1), q(2)]); // a new question, a fresh id
    expect(told(again.h.emitFrom)).toEqual([q(2).id]);
  });

  it('tells a peer that never listed rl2.sheet as before: today’s shape is told, after a restart too, and nothing is kept for it', async () => {
    const d = disk();
    const first = await run(d);
    first.r.snapshot([q(1)]); // today's shape: a MAWS-run session's sheet item, with no silence
    expect(told(first.h.emitFrom)).toEqual([q(1).id]);
    first.h.stop();
    const again = await run(d);
    again.r.snapshot([q(1)]);
    expect(told(again.h.emitFrom)).toEqual([q(1).id]); // as before this child: the app started again tells it again
    expect(d.read()).toBeUndefined();
  });

  it('reads the set of a machine that has a record and later sends today’s shape', async () => {
    const d = disk();
    const first = await run(d);
    first.r.snapshot([q(1)], MINI, [q(1).id]); // first contact: accounted for
    first.r.snapshot([]); // today's shape without it: q1 stays
    first.h.stop();
    const again = await run(d);
    again.r.snapshot([q(1), q(2)]); // today's shape, past the quiet period
    expect(told(again.h.emitFrom)).toEqual([q(2).id]);
  });

  it('keeps the machine’s word for an item that is not a sheet item: silent, it raises nothing on a machine contacted before', async () => {
    const { r, h } = await run(disk());
    r.snapshot([], MINI, []);
    const asked = item('app-b6', 'permission', T);
    r.grey();
    r.snapshot([asked], MINI, [asked.id]);
    expect(told(h.emitFrom)).toEqual([]);
    const fresh = item('app-b6', 'plan', T);
    r.session('app-b6', [asked, fresh]);
    expect(told(h.emitFrom)).toEqual([fresh.id]);
  });
});

// C6.2 M1, with remote lane B's own attention part over a link in memory (Z9 and Z10): the items no row places are met
// by the notifier as any of the machine's are, told only at their placing, and counted nowhere while held
describe('another machine’s sheet questions, placed by the org’s rows', () => {
  const TERMINAL = '5eed0000-0000-4000-8000-0000000000a1';
  const notified = (emitFrom: ReturnType<typeof vi.fn>) => emitFrom.mock.calls.filter(([, name]) => name === 'attention.notified').map(([, , payload]) => payload as { appSessionId: string; attentionId: string });
  const told = (emitFrom: ReturnType<typeof vi.fn>) => notified(emitFrom).map((payload) => payload.attentionId);
  const sheetItem = (app: string, engine: string, question: string, call: string, at = T) =>
    item(app, 'async_input', at, { id: `sheet:${engine}:${question}` as AttentionItem['id'], sessionId: engine as never, request: { requestId: question as never, toolUseId: call as never, taskId: null, agentId: null } });
  function realRemote() {
    const link = new FakeLink(MINI);
    link.peers = ['rl2.executor.machine', 'rl2.feeds', 'rl2.sheet'];
    const rows = new Map<string, 'A' | 'B'>();
    const held = new Set<string>();
    const roster = new Set<(machines: readonly MachineRef[]) => void>();
    const emitted = vi.fn();
    const view = createRemoteAttention({
      remote: (machine) => (machine === MINI ? link : null),
      onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
      emit: (...args) => void emitted(...args),
      streamItems: () => [],
      laneOf: (_machine, session) => rows.get(session) ?? null,
      holds: (_machine, app) => held.has(app),
      log: () => {},
    });
    const sub = () => link.open().find((one) => one.request.feed === 'attention')!;
    let seq = 0;
    return {
      titles: new Map<string, string>(),
      view,
      emitted,
      rows,
      held,
      up: () => roster.forEach((listener) => listener([MINI])),
      listed(items: AttentionItem[], silent: string[] = []) {
        sub().sink.subbed('snapshot', { epoch: 'attention:boot-1', seq: 0 });
        sub().sink.snapshot({ epoch: 'attention:boot-1', seq: 0 }, { items, silent });
      },
      change: (app: string, items: AttentionItem[], silent: string[] = []) => sub().sink.event({ epoch: 'attention:boot-1', seq: ++seq }, { appSessionId: app, items, silent }),
    };
  }
  const started = (r: ReturnType<typeof realRemote>) => {
    const h = harness({ remote: r as unknown as FakeRemote, focused: true });
    r.up();
    return h;
  };

  it('meets an item held at a first snapshot within the quiet period, and says it under its row later raising no notice', async () => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = realRemote();
    const h = started(r);
    const q1 = sheetItem('app-t', TERMINAL, 'q1', 'toolu_t1');
    r.listed([q1]);
    expect(r.view.machine(MINI)!.unplaced).toHaveLength(1);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0); // a held item is counted nowhere
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    r.rows.set(TERMINAL, 'A');
    r.view.rowsChanged();
    expect([...r.view.machine(MINI)!.sessions.keys()]).toEqual([TERMINAL]);
    expect(told(h.emitFrom)).toEqual([]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
  });

  it('tells an item that arrived in a change past the quiet period, held, once at its placing', async () => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = realRemote();
    const h = started(r);
    r.listed([]);
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    const q1 = sheetItem('app-t', TERMINAL, 'q1', 'toolu_t1');
    r.change('app-t', [q1]);
    expect(told(h.emitFrom)).toEqual([]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
    r.rows.set(TERMINAL, 'A');
    r.view.rowsChanged();
    r.view.rowsChanged();
    expect(told(h.emitFrom)).toEqual([q1.id]);
    expect(notified(h.emitFrom)).toMatchObject([{ appSessionId: TERMINAL, attentionId: q1.id }]); // under its row
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
  });

  it('never tells an item again when it moves rows, nor a second question of its call that arrives after the move', async () => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = realRemote();
    const h = started(r);
    r.listed([]);
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    r.held.add('app-t'); // this app holds the index's app session before the listing names the terminal session
    r.view.rowsChanged();
    const q1 = sheetItem('app-t', TERMINAL, 'q1', 'toolu_t1');
    r.change('app-t', [q1]);
    expect(told(h.emitFrom)).toEqual([q1.id]);
    r.rows.set(TERMINAL, 'A');
    r.view.rowsChanged();
    expect([...r.view.machine(MINI)!.sessions.keys()]).toEqual([TERMINAL]);
    const q2 = sheetItem('app-t', TERMINAL, 'q2', 'toolu_t1');
    r.change('app-t', [q1, q2]);
    expect(told(h.emitFrom)).toEqual([q1.id]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
  });
});

// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q10): a board item is told by
// no notice of MAWS's, this Mac's or another machine's, focused or not: the asker's mod announces a new blocking task. Its
// session counts in the dock's badge as any waiting session does. The spine gives every board item as silent; these cases
// give them aloud, so the notifier's own pass is what they hold.
describe('a session’s board items', () => {
  const task = (app: string, id: string) =>
    item(app, 'async_input', T, { id: `board:${id}` as AttentionItem['id'], summary: 'Log in to the cloud console', request: { requestId: id as never, toolUseId: null, taskId: null, agentId: null } });

  it('one arriving makes no notification and no attention.notified; its session counts in the badge until it goes', () => {
    const h = harness();
    h.set(CHARTER, [task(CHARTER, 't1')]);
    h.set(CHARTER, [task(CHARTER, 't1'), task(CHARTER, 't4')]);
    expect(posted()).toHaveLength(0);
    expect(bounces()).toHaveLength(0);
    expect(emitted(h.emit, 'attention.notified')).toEqual([]);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.set(CHARTER, []);
    expect(os.badge).toHaveBeenLastCalledWith(null, 0);
  });

  it('another machine’s makes none: in a live update after its first snapshot, and in a first snapshot past the startup silence; its session counts in the badge', async () => {
    const { REMOTE_STARTUP_SILENCE_MS } = await import('./notifier');
    const r = fakeRemote();
    const h = harness({ remote: r });
    r.snapshot([]);
    r.session('app-mini', [task('app-mini', 't7')]);
    expect(posted()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 1);
    h.state.focused = true;
    r.session('app-mini', [task('app-mini', 't7'), task('app-mini', 't8')]);
    expect(emitted(h.emitFrom, 'attention.notified')).toEqual([]);
    expect(h.emitFrom).not.toHaveBeenCalled();
    h.state.focused = false;
    h.state.clock += REMOTE_STARTUP_SILENCE_MS + 1;
    const other = 'OtherMachineRef0000000' as MachineRef;
    r.snapshot([task('app-other', 't7')], other);
    expect(posted()).toHaveLength(0);
    expect(os.badge).toHaveBeenLastCalledWith(null, 2);
  });
});

// RW10 G3: the turns of the person's sessions on another machine, by what that machine says of them
describe('a finished turn on another machine', () => {
  const APP = 'app-mini';
  const turn = (phase: 'working' | 'waiting' | 'idle' | 'failed', startedAt: string | null, endedAt: string | null) => ({ turn: { phase, startedAt, endedAt } });
  const [T1, T2, T3, T4] = ['2026-09-28T09:01:00Z', '2026-09-28T09:02:00Z', '2026-09-28T09:03:00Z', '2026-09-28T09:04:00Z'];
  const said = (line: string) => ({ says: { activity: null, line } });
  const lab = (over: Parameters<typeof harness>[0] = {}) => {
    const r = fakeRemote();
    r.titles.set(`${MINI}/${APP}`, 'Nightly build');
    r.snapshot([]);
    return { r, h: harness({ remote: r, ...over }) };
  };

  it('is told once, titled by its machine and row, and a press goes to it there', () => {
    const { h } = lab();
    h.summary(APP, turn('working', T1, null), true);
    expect(posted()).toHaveLength(0);
    h.summary(APP, { ...turn('idle', T1, T2), ...said('Built it.') });
    h.summary(APP, said('Built it.'));
    h.summary(APP, turn('idle', T1, T2), true); // the snapshot after a reconnect
    expect(posted().map((n) => n.options)).toEqual([{ title: 'mini · Nightly build', body: 'Built it.', silent: true }]);
    posted()[0].fire('click');
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith({ appSessionId: APP, attentionId: null, source: 'notification' }, MINI);
  });

  it('is not told of what the first word after a start says, whenever that comes', () => {
    const { h } = lab();
    h.state.clock += 60 * 60_000;
    h.summary(APP, turn('idle', T1, T2), true);
    h.summary('app-2', turn('idle', T1, T2));
    expect(posted()).toHaveLength(0);
  });

  it('that ran while the machine was out of reach, or between two of its words, is told at the next', () => {
    const { h } = lab();
    h.summary(APP, turn('working', T1, null), true);
    h.summary(APP, turn('idle', T1, T2), true);
    expect(posted()).toHaveLength(1);
    h.summary(APP, turn('idle', T3, T4));
    expect(posted()).toHaveLength(2);
    h.summary(APP, turn('idle', T3, '2026-09-28T09:05:00Z')); // a file read again: no turn began
    h.summary(APP, turn('failed', T4, '2026-09-28T09:06:00Z')); // told as what needs the person
    expect(posted()).toHaveLength(2);
  });

  it('is not told of another person’s session, of one a terminal runs there, or where turns are not asked for', () => {
    const turns = (h: ReturnType<typeof harness>, over: Partial<SummaryParts> = {}) => {
      h.summary(APP, { ...turn('working', T1, null), ...over }, true);
      h.summary(APP, turn('idle', T1, T2));
    };
    turns(lab({ mine: false }).h);
    turns(lab().h, { holder: 'terminal' });
    turns(lab({ settings: { ...SETTINGS, notifications: { ...SETTINGS.notifications, kinds: { ...SETTINGS.notifications.kinds, turnFinished: false } } } }).h);
    turns(lab({ settings: { ...SETTINGS, notifications: { ...SETTINGS.notifications, enabled: false } } }).h);
    expect(posted()).toHaveLength(0);
  });

  it('says nothing of the session being looked at, and speaks in the app while another is', () => {
    const { h } = lab({ focused: true });
    const run = (from: string, to: string) => (h.summary(APP, turn('working', from, null)), h.summary(APP, turn('idle', from, to)));
    h.state.viewing = addressOf(MINI, APP as AppSessionId);
    run(T1, T2);
    expect(h.emitFrom).not.toHaveBeenCalled();
    h.state.viewing = CHARTER;
    run(T3, T4);
    expect(h.emitFrom.mock.calls).toMatchObject([[MINI, 'attention.notified', { appSessionId: APP, attentionId: null, delivery: 'in-app' }]]);
    expect(posted()).toHaveLength(0);
  });

  it('of one put away here is told once it says something to the person, and not when they acted meanwhile', () => {
    const { h } = lab();
    const key = addressOf(MINI, APP as AppSessionId);
    const person = (addressed: string | null) => ({ person: { v: 10, promptAt: T1, presentAt: null, addressed: addressed === null ? null : { uuid: 'u' as never, at: addressed }, error: null, unsure: null, script: false } });
    h.view.putTriage(key, { state: 'completed', at: T1, until: null, covers: COVERS_NOTHING });
    h.summary(APP, { ...turn('working', T1, null), ...person(null) }, true);
    h.summary(APP, { ...turn('idle', T1, T2), ...said('Done here.') });
    expect(posted()).toHaveLength(0);
    h.summary(APP, person(T2));
    expect(posted().map((n) => n.options.body)).toEqual(['Done here.']);
    h.view.putTriage(key, { state: 'completed', at: T3, until: null, covers: { ...COVERS_NOTHING, addressedAt: T2 } });
    h.summary(APP, turn('working', T3, T2));
    h.summary(APP, turn('idle', T3, T4));
    h.view.putTriage(key, { state: 'completed', at: '2026-09-28T09:05:00Z', until: null, covers: { ...COVERS_NOTHING, addressedAt: T4 } });
    h.summary(APP, person(T4));
    expect(posted()).toHaveLength(1);
  });
});
