// A mod's notifications (`$.ui.notify`; the mod client repair, U4), raised by main alone, beside the notifier and by its
// rules: the settings' switch and sound, a banner while MAWS is not in front, a toast in the window while it is. The
// title is the mod's name, as the engine gives it, then the mod's own title; the click opens the session. One with a key
// takes the place of the last under that key, booked or shown, as `cancelNotify` takes it away. A booked one is timed
// here, so it is told though its session went to rest meanwhile, and `untilBack` drops it once the person looks at the
// session. The engine host holds each until it is claimed, at the moment it is raised, so one booked in an app that quit
// is met again at the next start (`session.ui.held`).
import { MOD_NOTICE_TEXT_MAX, modNoticeTitle } from '@shared/attention/mod-notice';
import type { SurfaceNotification } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { EventPayload, Settings } from '@shared/ipc/schema';
import type { AttentionNavigate } from '@shared/ipc/schema/attention';
import { isNoClient, type ClientPort, type NotificationHandle, type NotifyEvent } from '@shared/client/port';
import type { SpineView } from '@shared/spine/view';
import { isAway } from '@shared/triage/place';
import type { HostSupervisor } from '../hosts/supervisor';

export type ModNoticeHosts = Pick<HostSupervisor, 'dispatch' | 'onEvent'>;
export interface ModNoticeDeps {
  hosts: ModNoticeHosts;
  view: Pick<SpineView, 'record' | 'engineStatuses' | 'triage' | 'attention' | 'on'>;
  port: Pick<ClientPort, 'notify' | 'focus'>;
  isFocused(): boolean;
  isViewing(appSessionId: AppSessionId): boolean;
  navigate(navigation: AttentionNavigate): void;
  settings(): Settings;
  /** To one window: a toast is raised once, however many are open. */
  emit(name: 'attention.notified', payload: EventPayload<'attention.notified'>): unknown;
}
export interface ModNotices {
  /** The person looks at the session now. */
  seen(appSessionId: AppSessionId): void;
  stop(): void;
}

export const BOOKED_MAX = 64; // of one session; past it a new one is not booked, and stays the host's until it goes
const SHOWN_MAX = 16; // keyless banners of one mod in one session, the oldest taken back first
const STALE_MS = 24 * 60 * 60 * 1_000; // a held one older than this tells nothing any more
const RETRY_MS = 5_000; // before a claim nobody answered is asked again
const WAKE_MS = 30_000; // a timer stands still while the Mac sleeps, so the clock is read again at least this often

interface Booked {
  appSessionId: AppSessionId;
  notification: SurfaceNotification;
  due: number;
  orphan: boolean; // the engine that sent it has gone, and its claim with it
}

export function startModNotices(deps: ModNoticeDeps): ModNotices {
  const { hosts, view, port } = deps;
  const met = new Set<string>();
  const attached = new Set<AppSessionId>();
  const lastSeen = new Map<AppSessionId, number>();
  let booked: Booked[] = [];
  let shown: { appSessionId: AppSessionId; source: string; key: string | null; handle: NotificationHandle }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const under = (appSessionId: AppSessionId, source: string, key: string | null) => (other: { appSessionId: AppSessionId; source: string; key: string | null }) =>
    other.appSessionId === appSessionId && other.source === source && other.key === key;
  const of = ({ appSessionId, notification }: Booked) => ({ appSessionId, source: notification.source, key: notification.key });
  const takeBack = (gone: (entry: (typeof shown)[number]) => boolean) => {
    const closing = shown.filter(gone);
    shown = shown.filter((entry) => !closing.includes(entry));
    for (const { handle } of closing) handle.close();
  };
  const arm = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (booked.length === 0) return;
    const next = Math.min(...booked.map(({ due }) => due)) - Date.now();
    timer = setTimeout(fire, Math.min(Math.max(next, 0), WAKE_MS));
    timer.unref?.();
  };
  const fire = () => {
    const now = Date.now();
    const due = booked.filter((entry) => entry.due <= now).sort((a, b) => a.due - b.due);
    booked = booked.filter((entry) => entry.due > now);
    for (const entry of due) void raise(entry.appSessionId, entry.notification, entry.orphan);
    arm();
  };

  const post = (appSessionId: AppSessionId, notification: SurfaceNotification) => {
    const policy = deps.settings().notifications;
    const record = view.record(appSessionId);
    if (!policy.enabled || record === null || record.archived) return;
    // snoozed or completed: only a wait is told of it, as the notifier has it
    if (isAway(view.triage(appSessionId), record.person, Date.now(), view.attention(appSessionId), record.held, record.readAhead)) return;
    const tell = (delivery: EventPayload<'attention.notified'>['delivery']) =>
      deps.emit('attention.notified', { appSessionId, attentionId: null, delivery, at: new Date().toISOString(), mod: notification });
    const { source, key } = notification;
    if (key !== null) takeBack(under(appSessionId, source, key));
    if (deps.isViewing(appSessionId) && notification.untilBack) return;
    if (deps.isFocused()) return void tell('in-app');
    const fallBack = () => {
      port.focus(null, 'request');
      tell('fallback');
    };
    let handle: NotificationHandle | null = null;
    let ended = false; // an end the port reported before its handle came back
    const end = () => {
      ended = true;
      shown = shown.filter((entry) => entry.handle !== handle);
    };
    const onEvent = (event: NotifyEvent) => {
      if (event.kind === 'shown') return void tell('os');
      if (event.kind === 'closed') return end();
      if (event.kind === 'failed') {
        end();
        return fallBack();
      }
      if (event.kind !== 'clicked') return;
      end();
      port.focus(null, 'bring');
      deps.navigate({ appSessionId, attentionId: null, source: 'notification' });
    };
    const answer = port.notify(null, { title: modNoticeTitle(notification), body: notification.text.slice(0, MOD_NOTICE_TEXT_MAX), silent: !policy.sound }, onEvent);
    if (isNoClient(answer) || 'unsupported' in answer) return fallBack();
    handle = answer;
    if (ended) return;
    shown.push({ appSessionId, source, key, handle });
    const keyless = shown.filter(under(appSessionId, source, null));
    if (keyless.length > SHOWN_MAX) takeBack((entry) => entry === keyless[0]);
  };

  // null: nobody answered
  const claim = async (appSessionId: AppSessionId, id: string): Promise<boolean | null> => {
    const claimed = await hosts.dispatch('engine-host', 'session.ui.claimNotification', { appSessionId, id });
    return claimed.ok ? (claimed.value as { claimed: boolean }).claimed : null;
  };
  async function raise(appSessionId: AppSessionId, notification: SurfaceNotification, orphan = false): Promise<void> {
    const mine = orphan || (await claim(appSessionId, notification.id));
    if (mine === null && attached.has(appSessionId)) {
      // its host still holds it, and would give it again: asked once more, or raised as an orphan once the engine has gone
      booked.push({ appSessionId, notification, due: Date.now() + RETRY_MS, orphan: false });
      return arm();
    }
    if (mine !== false) post(appSessionId, notification);
  }

  const drop = (gone: (entry: Booked) => boolean) => {
    const dropped = booked.filter(gone);
    if (dropped.length === 0) return dropped;
    booked = booked.filter((entry) => !dropped.includes(entry));
    arm();
    return dropped;
  };
  const take = (appSessionId: AppSessionId, notification: SurfaceNotification) => {
    if (met.has(notification.id)) return;
    met.add(notification.id);
    if (met.size > 1_000) met.delete(met.values().next().value!);
    const { source, key, dueAt } = notification;
    if (key !== null) drop((entry) => under(appSessionId, source, key)(of(entry)));
    // the person was back since it was sent: off the host's hands too, or the next start would meet it again
    if (notification.untilBack && (lastSeen.get(appSessionId) ?? 0) >= Date.parse(notification.sentAt)) return void claim(appSessionId, notification.id);
    const due = dueAt === null ? 0 : Date.parse(dueAt);
    if (!(due > Date.now())) return void raise(appSessionId, notification);
    if (booked.filter((entry) => entry.appSessionId === appSessionId).length >= BOOKED_MAX) return;
    booked.push({ appSessionId, notification, due, orphan: false });
    arm();
  };

  // What an engine host kept from before this app listened: of those already due, each one with a key, and of a mod's
  // without one the newest alone
  const readHeld = async (appSessionId: AppSessionId) => {
    const held = await hosts.dispatch('engine-host', 'session.ui.held', { appSessionId });
    if (!held.ok) return;
    const { notifications } = held.value as { notifications: SurfaceNotification[] };
    const now = Date.now();
    const ready = new Map<string, SurfaceNotification>();
    for (const notification of notifications) {
      if (met.has(notification.id)) continue;
      const due = Date.parse(notification.dueAt ?? notification.sentAt);
      if (due > now || (notification.key !== null && now - due < STALE_MS)) {
        take(appSessionId, notification);
        continue;
      }
      const passed = now - due < STALE_MS ? ready.get(notification.source) : notification;
      if (passed !== notification) ready.set(notification.source, notification);
      if (passed === undefined) continue;
      met.add(passed.id);
      void claim(appSessionId, passed.id);
    }
    for (const notification of ready.values()) take(appSessionId, notification);
  };
  const onEngine = (appSessionId: AppSessionId, on: boolean) => {
    if (on === attached.has(appSessionId)) return;
    if (on) {
      attached.add(appSessionId);
      void readHeld(appSessionId);
      return;
    }
    attached.delete(appSessionId);
    for (const entry of booked) if (entry.appSessionId === appSessionId) entry.orphan = true;
  };
  const offs = [
    hosts.onEvent('session.ui.notified', ({ appSessionId, notification }) => take(appSessionId as AppSessionId, notification)),
    hosts.onEvent('session.ui.notifyCancelled', ({ appSessionId, source, key }) => {
      const id = appSessionId as AppSessionId;
      // without a key the mod has gone: what it booked goes with it, and what it said stands
      if (key !== null) takeBack(under(id, source, key));
      drop((entry) => entry.appSessionId === id && entry.notification.source === source && (key === null || entry.notification.key === key));
    }),
    view.on('engine', (id, status) => onEngine(id, status?.process === 'ready' && status.uiSurface !== undefined)),
    view.on('record', (id, record) => void ((record === null || record.archived) && drop((entry) => entry.appSessionId === id))),
  ];
  for (const status of view.engineStatuses()) onEngine(status.appSessionId as AppSessionId, status.process === 'ready' && status.uiSurface !== undefined);

  return {
    seen(appSessionId) {
      lastSeen.set(appSessionId, Date.now());
      for (const { notification, orphan } of drop((entry) => entry.appSessionId === appSessionId && entry.notification.untilBack)) if (!orphan) void claim(appSessionId, notification.id);
    },
    stop() {
      for (const off of offs) off();
      booked = [];
      if (timer !== null) clearTimeout(timer);
      takeBack(() => true);
    },
  };
}
