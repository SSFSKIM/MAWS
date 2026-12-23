// A mod's notifications by main's hand (the mod client repair, U4): the wire's events in, banners and toasts out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyEvent, NotifyRequest } from '@shared/client/port';
import type { SurfaceNotification } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { COVERS_NOTHING } from '@shared/triage/state';
import { record } from '../../../test/support/builders';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { startModNotices } from './mod-notices';

const A = 'app-a' as AppSessionId;
const NOW = Date.parse('2026-12-22T10:00:00Z');
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

let made = 0;
const note = (more: Partial<SurfaceNotification> = {}): SurfaceNotification => ({
  id: `n-${(made += 1)}`, plugin: 'tea', source: 'tea@home', title: 'tea', text: 'Ready', key: null, sentAt: new Date(NOW).toISOString(), dueAt: null, untilBack: false, rewritten: false, ...more,
});
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const status = (more: object = {}) => ({ appSessionId: A, process: 'ready', uiSurface: { clientId: 'maws-main' }, ...more }) as never;

function rig({ held = [] as SurfaceNotification[], claims = (): boolean | null => true } = {}) {
  const view = fakeSpineView({ records: [record(A)] });
  const listeners = new Map<string, (payload: never) => void>();
  const claimed: string[] = [];
  const banners: { request: NotifyRequest; fire(event: NotifyEvent): void; close: ReturnType<typeof vi.fn> }[] = [];
  const state = { focused: false, viewing: false, settings: SETTINGS_DEFAULTS_V21, supported: true };
  const emit = vi.fn<(...args: unknown[]) => boolean>(() => true);
  const navigate = vi.fn();
  const focus = vi.fn();
  const notices = startModNotices({
    hosts: {
      onEvent: ((name: string, listener: (payload: never) => void) => (listeners.set(name, listener), () => listeners.delete(name))) as never,
      dispatch: (async (_owner: string, name: string, input: { id: string }) => {
        if (name === 'session.ui.held') return { ok: true, value: { placed: [], notifications: held } };
        claimed.push(input.id);
        const answer = claims();
        return answer === null ? { ok: false, error: { code: 'internal', message: 'gone' } } : { ok: true, value: { claimed: answer } };
      }) as never,
    },
    view,
    port: {
      notify: (_client, request, onEvent) => {
        if (!state.supported) return { unsupported: 'no' };
        const banner = { request, fire: onEvent, close: vi.fn() };
        banners.push(banner);
        return banner;
      },
      focus,
    },
    isFocused: () => state.focused, isViewing: () => state.focused && state.viewing, navigate, settings: () => state.settings, emit: emit as never,
  });
  const say = async (notification: SurfaceNotification) => {
    listeners.get('session.ui.notified')!({ appSessionId: A, notification } as never);
    await vi.advanceTimersByTimeAsync(0);
  };
  const cancel = (key: string | null) => listeners.get('session.ui.notifyCancelled')!({ appSessionId: A, plugin: 'tea', source: 'tea@home', key } as never);
  return { view, notices, claimed, banners, state, emit, navigate, focus, say, cancel, texts: () => banners.map(({ request }) => request.body) };
}

describe('a mod’s notification', () => {
  it('is a banner under the mod’s name while MAWS is not in front, and its click opens the session', async () => {
    const { say, banners, claimed, emit, navigate, focus } = rig();
    await say(note({ id: 'one', title: 'Kettle', text: 'Boiled' }));
    await say(note({ rewritten: true }));
    expect(banners.map(({ request }) => request)).toEqual([{ title: 'tea · Kettle', body: 'Boiled', silent: true }, { title: 'tea (changed by another mod)', body: 'Ready', silent: true }]);
    expect(claimed[0]).toBe('one');
    banners[0]!.fire({ kind: 'shown' });
    expect(emit).toHaveBeenCalledWith('attention.notified', expect.objectContaining({ appSessionId: A, attentionId: null, delivery: 'os' }));
    banners[0]!.fire({ kind: 'clicked' });
    expect(focus).toHaveBeenCalledWith(null, 'bring');
    expect(navigate).toHaveBeenCalledWith({ appSessionId: A, attentionId: null, source: 'notification' });
  });

  it('is a toast while MAWS is in front, or where macOS takes none', async () => {
    const { say, state, banners, emit, focus } = rig();
    state.focused = true;
    const notification = note();
    await say(notification);
    expect(emit).toHaveBeenLastCalledWith('attention.notified', expect.objectContaining({ delivery: 'in-app', mod: notification }));
    Object.assign(state, { focused: false, supported: false });
    await say(note());
    expect(emit).toHaveBeenLastCalledWith('attention.notified', expect.objectContaining({ delivery: 'fallback' }));
    expect(focus).toHaveBeenCalledWith(null, 'request');
    expect(banners).toHaveLength(0);
  });

  it('follows the settings, and is not told of a session archived or put away, nor one another has raised', async () => {
    const off = rig();
    off.state.settings = { ...SETTINGS_DEFAULTS_V21, notifications: { ...SETTINGS_DEFAULTS_V21.notifications, enabled: false } };
    await off.say(note());
    off.state.settings = { ...SETTINGS_DEFAULTS_V21, notifications: { ...SETTINGS_DEFAULTS_V21.notifications, sound: true } };
    await off.say(note());
    expect(off.banners.map(({ request }) => request.silent)).toEqual([false]);
    off.view.putRecord({ ...record(A), archived: true });
    await off.say(note());
    expect(off.banners).toHaveLength(1);
    const away = rig();
    away.view.putTriage(A, { state: 'snoozed', until: null, at: inMs(0), covers: COVERS_NOTHING });
    await away.say(note());
    expect(away.banners).toHaveLength(0);
    const other = rig({ claims: () => false });
    await other.say(note());
    expect(other.banners).toHaveLength(0);
  });

  it('with a key replaces the last, booked or shown, and goes when the mod takes it back', async () => {
    const { say, cancel, banners, texts } = rig();
    await say(note({ key: 'k', text: 'one' }));
    await say(note({ key: 'k', text: 'two' }));
    expect(banners[0]!.close).toHaveBeenCalled();
    await say(note({ key: 'b', text: 'later', dueAt: inMs(5_000) }));
    await say(note({ key: 'b', text: 'later still', dueAt: inMs(9_000) }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(texts()).toEqual(['one', 'two', 'later still']);
    cancel('k');
    expect(banners[1]!.close).toHaveBeenCalled();
    await say(note({ key: 'b', text: 'never', dueAt: inMs(5_000) }));
    cancel('b');
    await say(note({ text: 'nor this', dueAt: inMs(5_000) }));
    cancel(null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(texts()).toHaveLength(3);
  });

  it('is told when booked for, though its session went to rest, and not once the person was back where the mod said so', async () => {
    const { say, view, notices, texts, state } = rig({ claims: () => null });
    view.setStatus(status());
    await say(note({ text: 'booked', dueAt: inMs(60_000) }));
    await say(note({ text: 'gone', dueAt: inMs(60_000), untilBack: true }));
    view.setStatus(status({ process: 'exited', uiSurface: undefined }));
    notices.seen(A);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(texts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(texts()).toEqual(['booked']);
    await say(note({ text: 'here', sentAt: inMs(0), dueAt: inMs(1_000), untilBack: true }));
    Object.assign(state, { focused: true, viewing: true });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(texts()).toEqual(['booked']);
  });

  it('kept by a host from before this app listened is met at its start: what is booked, and the newest of the rest', async () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    const { view, claimed, texts } = rig({ held: [
      note({ id: 'stale', text: 'yesterday', sentAt: at(26 * 3_600_000) }), note({ id: 'old', text: 'an hour ago', sentAt: at(3_600_000) }),
      note({ id: 'new', text: 'just now', sentAt: at(60_000) }), note({ id: 'booked', text: 'soon', dueAt: inMs(5_000) }),
    ] });
    view.setStatus(status());
    await vi.advanceTimersByTimeAsync(0);
    expect(texts()).toEqual(['just now']);
    expect([...claimed].sort()).toEqual(['new', 'old', 'stale']);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(texts()).toEqual(['just now', 'soon']);
  });

  it('kept with a key of its own is told though its mod has a newer one', async () => {
    const { view, texts } = rig({ held: [note({ text: 'eggs', key: 'eggs' }), note({ text: 'tea', key: 'tea' })] });
    view.setStatus(status());
    await vi.advanceTimersByTimeAsync(0);
    expect(texts()).toEqual(['eggs', 'tea']);
  });

  it('dropped since the person was back is off the host’s hands, though they came back before it was read', async () => {
    const { view, notices, say, claimed, texts } = rig({ held: [note({ id: 'kept', dueAt: inMs(5_000), untilBack: true })] });
    await say(note({ id: 'booked', dueAt: inMs(5_000), untilBack: true }));
    notices.seen(A);
    view.setStatus(status());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(claimed.sort()).toEqual(['booked', 'kept']);
    expect(texts()).toEqual([]);
  });

  it('whose claim nobody answered is claimed again, not raised, while its engine is there', async () => {
    let answer: boolean | null = null;
    const { view, say, claimed, texts } = rig({ claims: () => answer });
    view.setStatus(status());
    await say(note({ id: 'one', text: 'one' }));
    expect(texts()).toEqual([]);
    answer = true;
    await vi.advanceTimersByTimeAsync(6_000);
    expect([claimed, texts()]).toEqual([['one', 'one'], ['one']]);
  });
});
