// The composer and card harness page (`#composer`; C7 execution document, M2 and Acceptance item 2): two panes, each
// showing a session's waiting request in one X4 placement (`docked`: since UX wave U1b, its transcript's end; in a focusable article as C5's
// Overview card holds it, in a hover card, inline), over the app's real stores and C5's real key dispatcher, with the
// engine behind them (C3's replay under MAWS_ENGINE_REPLAY=1). Main blocks navigation, so an end-to-end test cannot
// change the query within a launch: it launches its replay through `window.maws` and tells the page what to show
// through `window.__maws_cards`. `?session=<appSessionId>&placement=<placement>` sets pane 0 on load for manual use,
// and `?theme=dark` the theme. M3's editor has its own page (`#editor`). M4 adds the composer as a pane kind, over the
// layout store's panes (so the one app-level ⌘. and ⌘L resolve the focused pane as they do in the shell), with C10's
// setup intent stubbed (`intent-stub.ts`) and a stub card docked through `dockCard`. M4b shows a composer pane's
// transcript above it on request (C6's slot, with the composer's edit-and-resubmit registered as the app registers it),
// and can fail a composer's next `session.send` before it reaches main. W2: that composer sits in C5's own composer
// column, as a started session pane holds it, and `wide` spans the page so the column reaches its cap.
// UX wave U4a (M8): `stacked` mounts that transcript as the session's pane does (`waiting="stacked"`), so a message that
// waits is drawn in the composer's stack alone; a replayed launch has no index record, so the `shell` pane, the real
// SessionPane, shows its unstarted frame for it.
// E9 (M5): the page mounts the app's dictation key and controller beside ComposerAppKeys, and reads its store; it
// connects the settings store as App.tsx does, so a keymap override (the dictation key's binding) and the recognition
// language reach the dispatcher and the controller.
// P5 O6 M2: the page holds addresses. `window.__maws_cards` speaks the raw bridge's bare ids, as the specs read them from
// `window.maws`: the page addresses each id it is handed with the local machine, and answers bare ones; its own labels
// name the bare id.
// UX wave U1c (M5's scenes): the transcript's "Approve and retry" under a call auto mode blocked, registered as App.tsx
// registers it, so a composer pane's transcript draws it as a session's pane does.
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import { registerBlockedCalls } from '../../blocked-call'; // UX wave U1c
import { Composer, ComposerAppKeys, connectComposer, connectInlineEdit, DictationKeys, DockedCardFrame, dockCard, registerSlashWidget, WidgetDialogHost } from '../../composer';
import { useDictationStore } from '../../composer/dictation/store';
import { setRewindWindow } from '../../composer/resubmit-seam';
import { ipc } from '../../ipc/client';
import { connectShell } from '../../ipc/events';
import { queryClient } from '../../ipc/query';
import { connectKeys } from '../../keymap/dispatcher';
import { useKeyChord } from '../../keymap/useKeyChord';
import { connectRequestCard, RequestCard, renderSessionRequest } from '../../request-card';
import { useSessions } from '../../stores/sessions';
import { ComposerColumn, SessionPane } from '../../session/SessionPane';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useHosts } from '../../stores/hosts';
import { useLayout } from '../../stores/layout';
import { useSettings } from '../../stores/settings';
import { Transcript, TranscriptSlot } from '../../transcript';
import { ipcSource } from '../../transcript/source/ipc'; // UX wave U1b
import { connectTranscript } from '../../transcript/shell';
import { RewindWidget } from '../../widgets/RewindWidget';
import type { CardsHarnessApi, HarnessPane, HarnessPlacement } from './api';
import { setStubIntent, stubLog } from './intent-stub';

declare global {
  interface Window {
    __maws_cards?: CardsHarnessApi;
  }
}

const PLACEMENTS: HarnessPlacement[] = ['docked', 'card', 'hover', 'inline'];
const local = (id: string): AppSessionId => addressOf(ipc.localMachine, id as AppSessionId);
// A pane as the page holds it: its session addressed.
function addressedPane(pane: HarnessPane): HarnessPane {
  if (pane === null || 'counter' in pane) return pane;
  return 'composer' in pane ? { ...pane, composer: local(pane.composer) } : { ...pane, appSessionId: local(pane.appSessionId) };
}
const at = (item: AttentionItem) => Date.parse(item.createdAt);
const oldest = (items: AttentionItem[]) => items.reduce<AttentionItem | null>((a, b) => (a === null || at(b) < at(a) ? b : a), null);

// The request a pane shows: the session's oldest waiting item (UC-1: an answered one waits nowhere, so none is shown).
function useShown(appSessionId: AppSessionId): AttentionItem | null {
  return oldest(useAttention((s) => selectPendingOf(s, appSessionId)));
}

// UX wave U1b (decision 16): the `docked` placement is where the app now draws a session's request, its transcript's
// end (and a question's form in its call's row), over the session's real transcript and the card's registered renderer.
function TranscriptEndPane({ appSessionId }: { appSessionId: AppSessionId }) {
  return <Transcript source={ipcSource(appSessionId)} variant="session" renderRequest={renderSessionRequest} className="h-96" />;
}

function RequestPane({ appSessionId, placement, index }: { appSessionId: AppSessionId; placement: HarnessPlacement; index: 0 | 1 }) {
  const item = useShown(appSessionId);
  if (placement === 'docked') return <TranscriptEndPane appSessionId={appSessionId} />;
  if (!item) return <p className="m-0 text-fg-faint">No request for {bareOf(appSessionId)}</p>;
  const card = <RequestCard key={item.id} item={item} request={null} placement={placement} paneIndex={index} />;
  switch (placement) {
    case 'card':
      return (
        <article tabIndex={0} aria-label={`card ${bareOf(appSessionId)}`} className="rounded-md border border-border bg-bg-raised p-3 outline-accent focus-visible:outline-2">
          {card}
        </article>
      );
    case 'hover':
      return (
        <div role="dialog" aria-label={`hover ${bareOf(appSessionId)}`} className="w-[342px] rounded-md border border-border-strong bg-bg-overlay p-4">
          {card}
        </div>
      );
    default:
      return card;
  }
}

// A region whose Enter binding only counts: it must never fire for a key pressed in the other pane.
function CounterPane({ onCount }: { onCount(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeyChord('request.accept', onCount, { within: ref });
  return (
    <div ref={ref} tabIndex={0} aria-label="counter" className="rounded-md border border-border p-3 text-fg-muted outline-accent focus-visible:outline-2">
      Another session · Enter counts here
    </div>
  );
}

function initialPanes(): [HarnessPane, HarnessPane] {
  const params = new URLSearchParams(location.search);
  const session = params.get('session');
  const placement = params.get('placement') as HarnessPlacement | null;
  return [session ? { appSessionId: local(session), placement: placement && PLACEMENTS.includes(placement) ? placement : 'docked' } : null, null];
}

// A stub card another child would dock (C10's trust card): the docked frame's chrome, focus and keys around it.
function StubCard({ appSessionId, onAccept }: { appSessionId: AppSessionId; onAccept(): void }) {
  return (
    <DockedCardFrame appSessionId={appSessionId} title="Trust this folder?" onAccept={onAccept} onDecline={null}>
      <p className="m-0">A stub card docked through dockCard.</p>
    </DockedCardFrame>
  );
}

// M4b: the composers' client, which fails a session's next `session.send` when the test asked for it.
const failSend = new Set<string>();
const composerClient: MawsBridge = {
  ...ipc,
  invoke: ((name, input, ...opts) => {
    const appSessionId = (input as { appSessionId?: string } | undefined)?.appSessionId;
    if (name === 'session.send' && appSessionId !== undefined && failSend.delete(appSessionId)) return Promise.resolve({ ok: false, error: { code: 'internal', message: 'write_failed: injected by the harness' } });
    return ipc.invoke(name, input, ...opts);
  }) as MawsBridge['invoke'],
};

// M4: the layout store's panes mirror the page's composer panes, so ComposerAppKeys resolves the focused pane's session.
function mirrorLayout(panes: [HarnessPane, HarnessPane]) {
  const tabsOf = (pane: HarnessPane) =>
    pane !== null && 'composer' in pane
      ? { tabs: [{ id: `session:${pane.composer}`, kind: 'session' as const, appSessionId: pane.composer as AppSessionId, pinned: false }], activeTabId: `session:${pane.composer}` }
      : { tabs: [{ id: 'diagnostics' as const, kind: 'diagnostics' as const, pinned: false }], activeTabId: 'diagnostics' }; // W5: a tab of no session (the Overview is no tab)
  useLayout.setState((s) => ({ main: { ...s.main, panes: [tabsOf(panes[0]), tabsOf(panes[1])] } }));
  // a replayed launch has no record and its intent is the stub's, so the real pane is told that it is an unstarted session
  for (const pane of panes) if (pane !== null && 'composer' in pane && pane.shell) useSessions.getState().addUnstarted(pane.composer as AppSessionId, { projectId: null, createdAt: '2026-09-28T00:00:00.000Z' });
}

export function ComposerHarness() {
  const [panes, setPanes] = useState(initialPanes);
  const counted = useRef(0);
  const stub = useRef<{ accepts: number; undock: (() => void) | null }>({ accepts: 0, undock: null });

  useEffect(() => {
    const theme = new URLSearchParams(location.search).get('theme');
    if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
    connectComposer(); // C5's session pane (a `shell` pane) finds the composer in its slot, as in the app
    // W3: C11's rewind picker, which `/rewind` and Esc Esc open as the app's floating dialog. UX wave U1a §F: the hosts
    // store, which App.tsx connects app-wide (connectSupervisorNotices), so a plan card reads main's host.status here too.
    // UX wave U11a M3 (e2e run 43359967651): and the transcript in its slot, as App.tsx connects it, so a `shell` pane's
    // started session draws its transcript above its composer rather than C5's "Transcript unavailable"
    // UX wave U1b: and the request card as App.tsx connects it (the transcript's request renderer and the followers of
    // settlements), so a composer pane's transcript and a `shell` pane draw a waiting request where the app does
    const offs = [connectShell(), connectKeys(), connectInlineEdit(composerClient), connectTranscript(), connectRequestCard(), registerSlashWidget('rewind', { title: 'Rewind', component: RewindWidget }), useSettings.getState().connect(), useHosts.getState().connect(), registerBlockedCalls()];
    window.__maws_cards = {
      // Committed before the call returns: rendered later, the previous placement's card would still be in the page for
      // a test's next step to find (a docked card answering for the inline one it moved to).
      show: (shown) =>
        flushSync(() => {
          const next: [HarnessPane, HarnessPane] = [addressedPane(shown[0]), addressedPane(shown[1])];
          mirrorLayout(next);
          setPanes(next);
        }),
      counted: () => counted.current,
      intent: (appSessionId, intent) => setStubIntent(local(appSessionId), intent as Parameters<typeof setStubIntent>[1]),
      starts: () => stubLog.starts.map((start) => ({ ...start, appSessionId: bareOf(start.appSessionId) })),
      answerStart: (result) => stubLog.pending.shift()?.(result),
      patches: () => stubLog.patches.map((patch) => ({ ...patch, appSessionId: bareOf(patch.appSessionId) })),
      dockStub: (bare) => {
        const appSessionId = local(bare);
        stub.current.undock?.();
        stub.current.undock = dockCard(appSessionId, { id: 'harness:stub', render: () => <StubCard appSessionId={appSessionId} onAccept={() => void (stub.current.accepts += 1)} /> });
      },
      undockStub: () => {
        stub.current.undock?.();
        stub.current.undock = null;
      },
      stubAccepts: () => stub.current.accepts,
      failNextSend: (appSessionId) => void failSend.add(local(appSessionId)),
      rewindWindow: (ms) => setRewindWindow(ms),
      dictation: () => {
        const capture = useDictationStore.getState().capture;
        return capture && { phase: capture.phase, appSessionId: bareOf(capture.appSessionId) };
      },
      voiceNotice: () => {
        const notice = useDictationStore.getState().notice;
        return notice && { kind: notice.kind, message: notice.message };
      },
    };
    return () => {
      offs.forEach((off) => off());
      delete window.__maws_cards;
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <main className="grid h-full grid-cols-2 gap-6 overflow-auto bg-bg p-6 text-ui text-fg">
        {panes.map((pane, i) => {
          const index = i as 0 | 1;
          return (
            <section
              key={i}
              data-pane={index}
              aria-label={`pane ${index}`}
              onFocusCapture={() => useLayout.getState().focusPane(index)}
              className={`flex min-w-0 flex-col gap-3 ${pane !== null && (('shell' in pane && pane.shell) || ('wide' in pane && pane.wide)) ? 'col-span-2' : ''}`}
            >
              <button type="button" className="self-start rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg-muted">
                pane {index}
              </button>
              {pane === null ? null : 'counter' in pane ? (
                <CounterPane onCount={() => void (counted.current += 1)} />
              ) : 'composer' in pane && pane.shell ? (
                <div className="h-[36rem] overflow-hidden rounded-md border border-border">
                  <SessionPane appSessionId={pane.composer as AppSessionId} paneIndex={index} />
                </div>
              ) : 'composer' in pane ? (
                <div className="mt-auto flex min-w-0 flex-col gap-3">
                  {pane.transcript && <TranscriptSlot key={`transcript:${pane.composer}`} appSessionId={pane.composer as AppSessionId} className="h-72" waiting={pane.stacked ? 'stacked' : undefined} />}
                  {pane.transcript ? (
                    <ComposerColumn>
                      <Composer key={pane.composer} appSessionId={pane.composer as AppSessionId} paneIndex={index} client={composerClient} />
                    </ComposerColumn>
                  ) : (
                    <Composer key={pane.composer} appSessionId={pane.composer as AppSessionId} paneIndex={index} client={composerClient} />
                  )}
                </div>
              ) : (
                <RequestPane appSessionId={pane.appSessionId as AppSessionId} placement={pane.placement} index={index} />
              )}
            </section>
          );
        })}
      </main>
      <ComposerAppKeys />
      <DictationKeys />
      <WidgetDialogHost />
    </QueryClientProvider>
  );
}
