import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientOf } from '../ipc/clients';
import { emit, emitFrom } from '../ipc/events';
import { registerMainHandler } from '../ipc/router';
import { appWindows } from '../windows';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { digest, item, record } from '../../../test/support/builders';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../test/support/machine';
import { UNSAID } from '@shared/sessions/summary';
import type { MachineRef } from '@shared/machine/ref';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { emittedAttentionSource } from '../../services/sessions/index';
import { SessionReadModel } from '../../services/sessions/read-model';
import { createSpineView } from '../../services/sessions/spine-view';
import { PERSIST_RETRY_MS, startAttentionService } from '../../services/attention/service';
import { electronClientPort } from '../client/electron-port';
import { startAttention } from './index';

const electron = vi.hoisted(() => ({ shown: vi.fn(), badge: vi.fn(), bounce: vi.fn(), notices: [] as { fire(event: string, ...args: unknown[]): void }[] }));
vi.mock('electron', () => ({
  app: { on: vi.fn(), dock: { setBadge: electron.badge, bounce: electron.bounce } },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported() { return true; }
    private listeners = new EventEmitter();
    constructor() { electron.notices.push(this); }
    on(event: string, listener: (...args: unknown[]) => void) { this.listeners.on(event, listener); return this; }
    fire(event: string, ...args: unknown[]) { this.listeners.emit(event, {}, ...args); }
    show() { electron.shown(); }
    close() {}
  },
}));
vi.mock('../ipc/router', () => ({ registerMainHandler: vi.fn() }));
vi.mock('../ipc/events', () => ({ emit: vi.fn(), emitFrom: vi.fn() }));
vi.mock('../windows', () => ({ appWindows: vi.fn(() => []), isAppWindow: vi.fn(() => true) }));

// The silence of restored items end to end in process (P5 O3-C): the attention service marks them, the spine's view
// carries the marks in band with the read model's change, and the notifier announces none of them. P5 O3-D M1 (D13): the
// marks travel on attention.changed, which the read model and the view both tap from the bus, the read model first.
function inProcessView(model: SessionReadModel, bus: FakeBus) {
  model.register(emittedAttentionSource(bus.onEmitted));
  return createSpineView({
    mode: 'index', model, tap: bus.onEmitted,
    index: { unavailable: null, projects: { list: () => [], listWithRemoved: () => [] }, library: { fileLinkedPaths: () => [] }, triage: { get: () => null } },
    intents: { get: () => null, list: () => [] },
    acquire: () => Promise.reject(new Error('no session service here')),
  }).view;
}

describe('attention startup', () => {
  beforeEach(() => { vi.clearAllMocks(); electron.notices = []; vi.mocked(appWindows).mockReturnValue([]); });
  afterEach(() => vi.useRealTimers());
  it('keeps viewing across child-frame loads, and releases only a main-frame navigation without accumulating listeners', () => {
    const sender = Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => false });
    const win = Object.assign(new EventEmitter(), { webContents: sender, isFocused: () => true });
    vi.mocked(appWindows).mockReturnValue([win as never]);
    const id = 'viewed' as AppSessionId;
    const spine = fakeSpineView({ records: [record(id)] });
    const observe = (items: AttentionItem[]) => spine.setAttention(id, items);
    const stop = startAttention(spine, { local: TEST_MACHINE, settings: () => SETTINGS_DEFAULTS_V21, port: electronClientPort({ env: {}, openWindow: () => { throw new Error('already open'); } }) });
    const handler = vi.mocked(registerMainHandler).mock.calls.find(([name]) => name === 'attention.viewing')![1] as (input: { appSessionId: AppSessionId }, context: unknown) => void;
    const view = () => handler({ appSessionId: id }, { client: clientOf(sender as never), target: TEST_MACHINE });
    try {
      view();
      sender.emit('did-start-loading'); // also fires for an iframe
      sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
      observe([item(id, 'question', '2026-10-23T00:00:00Z')]);
      expect(emit).not.toHaveBeenCalled();
      sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
      observe([item(id, 'question', '2026-10-23T01:00:00Z')]);
      expect(emit).not.toHaveBeenCalled();
      for (let n = 0; n < 3; n++) {
        sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
        view();
        expect(sender.listenerCount('did-start-navigation')).toBe(2); // followAppPages and the page's ClientRef, however many pages
        expect(sender.listenerCount('destroyed')).toBe(1);
      }
      sender.emit('render-process-gone');
      observe([item(id, 'question', '2026-10-23T02:00:00Z')]);
      expect(emit).toHaveBeenCalledWith('attention.notified', expect.objectContaining({ appSessionId: id, delivery: 'in-app' }));
    } finally { stop(); }
  });

  // RW10 G3: a page's client names another machine's session by its bare id, with that machine as the target
  it('knows a page at another machine’s session by its address: the turn that ends there is told while the page is elsewhere, and not to who looks at it', () => {
    const sender = Object.assign(new EventEmitter(), { id: 8, isDestroyed: () => false });
    vi.mocked(appWindows).mockReturnValue([Object.assign(new EventEmitter(), { webContents: sender, isFocused: () => true }) as never]);
    const id = 'same-id' as AppSessionId; // on both
    let changed: (change: unknown) => void = () => {};
    const turn = (phase: string, endedAt: string | null) => ({ turn: { phase, startedAt: '2026-12-30T10:00:00Z', endedAt }, holder: 'self', updatedAt: '2026-12-30T10:00:00Z' });
    const ends = (at: string) => changed({ machine: OTHER_MACHINE, opening: false, moved: [{ app: id, was: { ...UNSAID, ...turn('working', null) }, is: { ...UNSAID, ...turn('idle', at) } }] });
    const stop = startAttention(fakeSpineView({ records: [record(id)] }), {
      local: TEST_MACHINE, settings: () => SETTINGS_DEFAULTS_V21, isMine: () => true, port: electronClientPort({ env: {}, openWindow: () => { throw new Error('already open'); } }),
      remoteTurns: { sayAgain: () => {}, onChange: (listener) => ((changed = listener as never), () => {}) },
    });
    const viewing = vi.mocked(registerMainHandler).mock.calls.find(([name]) => name === 'attention.viewing')![1] as (input: { appSessionId: AppSessionId | null }, context: unknown) => void;
    const look = (target: MachineRef) => viewing({ appSessionId: id }, { client: clientOf(sender as never), target });
    try {
      look(OTHER_MACHINE);
      ends('2026-12-30T10:01:00Z');
      expect(emitFrom).not.toHaveBeenCalled();
      look(TEST_MACHINE);
      ends('2026-12-30T10:02:00Z');
      expect(emitFrom).toHaveBeenCalledWith(OTHER_MACHINE, 'attention.notified', expect.objectContaining({ appSessionId: id, delivery: 'in-app' }));
    } finally { stop(); }
  });

  it('delivers a failed notification reply only after the newly created page asks for pending navigation', async () => {
    const id = 'cold-window' as AppSessionId;
    const spine = fakeSpineView({ records: [record(id)] });
    const win = { isMinimized: () => false, show: vi.fn(), focus: vi.fn() };
    const openWindow = vi.fn(() => win as never);
    const stop = startAttention(spine, { local: TEST_MACHINE, settings: () => SETTINGS_DEFAULTS_V21, port: electronClientPort({ env: {}, openWindow }),
      actions: { reply: vi.fn().mockRejectedValue(new Error('Host unavailable')), offer: vi.fn(), allow: vi.fn(), deny: vi.fn() } });
    try {
      spine.putDigest(digest(id, { phase: 'working' }));
      spine.putDigest(digest(id, { lastTurnEndedAt: '2026-10-23T00:00:00Z' }));
      electron.notices[0].fire('reply', 'Recover this exact reply');
      await vi.waitFor(() => expect(openWindow).toHaveBeenCalledOnce());
      expect(emit).not.toHaveBeenCalled(); // no subscriber yet in the new window
      const pending = vi.mocked(registerMainHandler).mock.calls.find(([name]) => name === 'attention.pendingNavigate')![1] as () => { navigate: unknown };
      expect(pending()).toEqual({ navigate: { appSessionId: id, attentionId: null, source: 'notification' } });
      expect(emit).toHaveBeenCalledExactlyOnceWith('attention.notified', { appSessionId: id, attentionId: null, delivery: 'in-app', at: expect.any(String), error: 'Host unavailable' }); // RW6: its words stand in the session
      expect(pending()).toEqual({ navigate: null });
      expect(emit).toHaveBeenCalledOnce();
    } finally { stop(); }
  });

  it('notifies live approvals during load retries while restoring persisted items silently', async () => {
    vi.useFakeTimers();
    const model = new SessionReadModel('index');
    const bus = fakeBus();
    const id = 'live' as AppSessionId;
    const restoredId = 'restored' as AppSessionId;
    model.register({ start: (writer) => {
      writer.observeRecord(record(id));
      writer.observeRecord(record(restoredId));
      return () => {};
    } });
    const listeners = new Map<string, (payload: { appSessionId: AppSessionId; items: AttentionItem[] }) => void>();
    const old = item(restoredId, 'error', '2026-10-01T00:00:00Z');
    const list = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue([old]);
    const service = startAttentionService({
      onEvent: (name, listener) => { listeners.set(name, listener as (payload: { appSessionId: AppSessionId; items: AttentionItem[] }) => void); return () => {}; },
      onState: () => () => {}, dispatch: async () => ({ ok: true, value: { event: null } }), register: () => {}, log: () => {},
      emit: bus.emit,
      store: { list, replaceForSession: async () => {}, retireForSession: async () => {} },
    });
    const stop = startAttention(inProcessView(model, bus), { local: TEST_MACHINE, settings: () => SETTINGS_DEFAULTS_V21, port: electronClientPort({ env: {}, openWindow: () => { throw new Error('not clicked'); } }) });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(list).toHaveBeenCalledTimes(2);
      const approval = item(id, 'permission', '2026-10-02T00:00:00Z');
      listeners.get('session.brokerItems')!({ appSessionId: id, items: [approval] });
      expect(electron.shown).toHaveBeenCalledTimes(1);
      expect(electron.badge).toHaveBeenLastCalledWith('1');
      await vi.advanceTimersByTimeAsync(PERSIST_RETRY_MS);
      await service.ready;
      expect(model.allAttention().get(restoredId)).toEqual([old]);
      expect(electron.shown).toHaveBeenCalledTimes(1);
      expect(electron.badge).toHaveBeenLastCalledWith('2');
      listeners.get('session.brokerItems')!({ appSessionId: id, items: [approval, item(id, 'question', '2026-10-02T01:00:00Z')] });
      expect(electron.shown).toHaveBeenCalledTimes(2);
      await service.settled();
    } finally { stop(); service.stop(); }
  });

  // P5 O7 M6 fix wave 1: a page's announcement (subscribe, then `attention.pendingNavigate`) is told every other machine's
  // attention again, which a reloaded page or a new window would otherwise lack until that machine's next snapshot
  it('tells a page that announces itself every machine’s attention again', () => {
    vi.mocked(registerMainHandler).mockClear();
    const remote = { machines: () => [], machine: () => null, onChange: () => () => {}, sayAgain: vi.fn() };
    const stop = startAttention(fakeSpineView(), { local: TEST_MACHINE, settings: () => SETTINGS_DEFAULTS_V21, port: electronClientPort({ env: {}, openWindow: () => { throw new Error('not clicked'); } }), remote });
    try {
      const pending = vi.mocked(registerMainHandler).mock.calls.find(([name]) => name === 'attention.pendingNavigate')![1] as () => { navigate: unknown };
      expect(remote.sayAgain).not.toHaveBeenCalled();
      expect(pending()).toEqual({ navigate: null });
      expect(remote.sayAgain).toHaveBeenCalledOnce();
    } finally { stop(); }
  });
});
