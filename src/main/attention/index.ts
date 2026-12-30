// Wires main's notifier to the app's windows (C5): focus is read from the windows themselves when an item arrives (no
// window, or none focused, is unfocused); the banners, the badge and a click's focus go through the client port, whose
// Electron form brings the window forward, re-creating it when none is open. The navigation goes through the relay
// (`navigation.ts`), which emits it to a page that is listening or keeps it for `attention.pendingNavigate`; any page
// load or window close makes the page un-announced again.
import { app, type App, type BrowserWindow, type WebContentsDidStartNavigationEventParams } from 'electron';
import type { ClientPort } from '@shared/client/port';
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientId } from '@shared/ipc/client';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { Settings } from '@shared/ipc/schema';
import { clientOf } from '../ipc/clients';
import { emit, emitFrom, emitTo } from '../ipc/events';
import { registerMainHandler } from '../ipc/router';
import { appWindows, isAppWindow } from '../windows'; // E2
import { createNavigationRelay } from './navigation';
import type { NotificationActions } from './actions';
import type { RemoteAttention } from '../lane-b/remote-attention';
import type { RemoteSummaries } from '../lane-b/remote-summaries';
import { startModNotices, type ModNoticeDeps } from './mod-notices'; // mod client repair, U4
import { startNotifier, type NotifierDeps, type NotifierView } from './notifier';

// P5 O3-C (reader R1): the notifier reads the spine through its view (`view`), restored items marked silent in band.
// P5 O7 M6: and other machines' attention beside it (`remote`, remote lane B's feeds; `remoteTitle`, the org rows'). The
// question sheet's C6.2: `remoteQuestions`, the sheet questions of other machines accounted for (./remote-questions.ts).
export function startAttention(
  view: NotifierView,
  deps: { local: MachineRef; actions?: NotificationActions; settings(): Settings; port: Pick<ClientPort, 'notify' | 'badge' | 'focus'> } & Pick<NotifierDeps, 'remoteTitle' | 'remoteQuestions' | 'isMine'> & { remote?: NonNullable<NotifierDeps['remote']> & Pick<RemoteAttention, 'sayAgain'>; remoteTurns?: Pick<RemoteSummaries, 'onChange' | 'sayAgain'>; mods?: Pick<ModNoticeDeps, 'hosts' | 'view'>; onShowAsked?(listener: (appSessionId: AppSessionId) => void): () => void },
): () => void {
  const viewing = new Map<ClientId, { appSessionId: AppSessionId | null; release(): void }>();
  registerMainHandler('attention.viewing', ({ appSessionId }, { client, target }) => {
    let page = viewing.get(client.id);
    if (!page) {
      const entry = {
        appSessionId: null as AppSessionId | null,
        unfollow: () => {},
        release() {
          if (viewing.get(client.id) !== entry) return;
          viewing.delete(client.id);
          entry.unfollow();
        },
      };
      viewing.set(client.id, entry);
      entry.unfollow = client.onGone(entry.release); // at once for a client already gone, which then views nothing
      if (!viewing.has(client.id)) return;
      page = entry;
    }
    page.appSessionId = appSessionId === null || target === deps.local ? (appSessionId as AppSessionId | null) : addressOf(target, appSessionId as AppSessionId); // RW10 G3: another machine's by its address
    seen();
  });
  // A window's page views what its live client last reported; a page that has not reported since it loaded views nothing.
  const isViewing = (id: AppSessionId) => appWindows().some((win) => win.isFocused() && viewing.get(clientOf(win.webContents).id)?.appSessionId === id);
  const relay = createNavigationRelay(emit, emitFrom);
  // P5 O7 M6 fix wave 1: the call is the page's announcement, made after it subscribed: every other machine's attention is
  // told it again too, which a reloaded page or a new window would otherwise lack until the machine's next snapshot
  registerMainHandler('attention.pendingNavigate', () => {
    deps.remote?.sayAgain();
    deps.remoteTurns?.sayAgain(); // RW10 G3
    return { navigate: relay.take() };
  });
  followAppPages(app, relay.pageGone);
  // The Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): a session's name pressed there, shown by
  // the road a pressed notification takes
  const offShown = deps.onShowAsked?.((appSessionId) => {
    deps.port.focus(null, 'bring');
    relay.deliver({ appSessionId, attentionId: null, source: 'notification' });
  });

  const isFocused = () => appWindows().some((win) => win.isFocused()); // E2: app windows only
  // Listen immediately, including during store retries; only restored arrivals are silent.
  const stop = startNotifier(view, { port: deps.port, actions: deps.actions, isFocused, isViewing, navigate: relay.deliver, failure: relay.failure, settings: deps.settings, emit, emitFrom, remote: deps.remote, remoteTitle: deps.remoteTitle, remoteTurns: deps.remoteTurns, isMine: deps.isMine, remoteQuestions: deps.remoteQuestions });
  const tellOne: ModNoticeDeps['emit'] = (name, payload) => {
    const windows = appWindows();
    const window = windows.find((win) => win.isFocused()) ?? windows[0];
    return window === undefined ? emit(name, payload) : emitTo(window.webContents, name, payload);
  };
  const notices = deps.mods && startModNotices({ ...deps.mods, port: deps.port, isFocused, isViewing, navigate: relay.deliver, settings: deps.settings, emit: tellOne });
  const seen = () => {
    if (notices) for (const { appSessionId } of viewing.values()) if (appSessionId !== null && isViewing(appSessionId)) notices.seen(appSessionId);
  };
  app.on('browser-window-focus', seen);
  return () => { stop(); offShown?.(); notices?.stop(); for (const page of viewing.values()) page.release(); };
}

// E2 start (E2 execution document, Design §7, Decision Log 21): only an app window's page load or close makes the page
// un-announced. Every window is hooked as it is created, before `createWindow` can register it, so the check is made
// when the event fires: a capture window's load (`deliverables/capture.ts`) leaves a pending navigation deliverable.
export function followAppPages(source: Pick<App, 'on'>, pageGone: () => void): void {
  const watch = (win: BrowserWindow) => {
    win.webContents.on('did-start-navigation', (details: WebContentsDidStartNavigationEventParams) => {
      if (isAppWindow(win) && details.isMainFrame && !details.isSameDocument) pageGone();
    });
    win.on('closed', () => {
      if (isAppWindow(win)) pageGone();
    });
  };
  appWindows().forEach(watch);
  source.on('browser-window-created', (_event, win) => watch(win));
}
// E2 end
