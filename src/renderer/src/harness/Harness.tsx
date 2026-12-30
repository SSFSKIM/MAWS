// The transcript harness page (`#transcript`): plays a fixture into the real Transcript at an adjustable speed, with a
// fixture picker, playback controls, "expand all old work", a theme toggle, a metrics overlay, and toasts naming every
// action the transcript calls (C7 and C8 are absent here), and assigns `window.__maws_harness` for Playwright. Two
// examples of what C7 and C8 do with the public surface: "Request cards" docks an example card in every pending
// request's slot through `renderRequest`, and after a subagent row is opened, "Show child" mounts a second Transcript
// with `variant: 'child'` over that agent's own events (C8's drill-in). UX wave U1b: once the page is asked to raise one
// of a fixture's asynchronous questions (`raise`, as a terminal session's bridge raises one), the transcript draws its
// requests through the real card's renderer, so the waiting question's form stands in the row of its call (Proof 3,
// `synthetic/questions`). UX wave U3b, landing 2 (M11): once a scene asks (`transcriptKeys`), the session's transcript opts into the
// transcript keys as a session pane's does, and `key` runs one on it as the app's handler would (its find bar, its prompt
// steps and arrows); until then it is mounted without them.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { ipc } from '../ipc/client';
import { ToolBody } from '../panel/ToolBody';
import { renderSessionRequest } from '../request-card'; // UX wave U1b
import { useLayout } from '../stores/layout';
import { shownKey, toolRefs } from '../stores/spaces';
import { useTranscriptStore } from '../stores/transcript';
import { WithFar } from '../transcript/far/FarLayer'; // RW10
import { goToPlace } from '../transcript/far/go';
import { openPlace, READ_TOOL } from '../transcript/far/open';
import { rowId } from '../transcript/model/keys';
import type { Row, SubagentRef } from '../transcript/model/rows';
import type { TranscriptSource } from '../transcript/source/types';
import type { TranscriptActions, RewindInterface } from '../transcript/view/context';
import { NO_ACTIONS } from '../transcript/view/context'; // E7
import { PANE_KEYS, paneControlsIn } from '../transcript/view/pane-controls'; // UX wave U3b, landing 2 (M11)
import { Transcript, type TranscriptListHandle } from '../transcript/view/Transcript';
import type { HarnessApi, HarnessMetrics } from './api';
import { FIXTURES, loadFixture } from './fixtures';
import { FrameMetrics, percentile } from './metrics';
import { HarnessSession } from './player';
import { textOfTurn } from './paged';
import { HarnessPlaces, olderPeer } from './places'; // RW10
import { questionCalls, raiseQuestion } from './questions'; // UX wave U1b

// `window.__maws_harness` is declared once for every harness page, this one's members included (`./env.d.ts`).

const SPEEDS = [0, 1, 4, 16];
// UX wave U1b: the session a transcript reads its waiting requests for, its store key's session part (the rows' rule,
// `useRowSession`): the part before the first `:`.
const sessionOfKey = (key: string) => (key.includes(':') ? key.slice(0, key.indexOf(':')) : key) as AppSessionId;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const painted = async () => {
  await nextFrame();
  await nextFrame();
};

export function Harness() {
  const params = new URLSearchParams(location.search);
  const [session, setSession] = useState<HarnessSession | null>(null);
  const [fixture, setFixture] = useState(params.get('fixture') ?? 'synthetic/500');
  const [speed, setSpeedState] = useState(Number(params.get('speed') ?? 1));
  const speedRef = useRef(speed);
  const setSpeed = (value: number) => {
    speedRef.current = value;
    setSpeedState(value);
  };
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const [opened, setOpened] = useState<SubagentRef | null>(null); // the last subagent row the transcript opened
  const [child, setChild] = useState<{ ref: SubagentRef; source: TranscriptSource } | null>(null);
  const [cards, setCards] = useState(false);
  const [realCards, setRealCards] = useState(false); // UX wave U1b: the real card's renderer, from the first `raise`
  const [keys, setKeys] = useState(false); // UX wave U3b, landing 2 (M11): the transcript keys, once a scene opts in
  const [inTab, setInTab] = useState(false); // RW10: the transcript in what a session's tab wraps it in, once a scene asks for `places`
  const places = useRef<HarnessPlaces | null>(null);
  const shown = useLayout((state) => state.shown);
  const reading = useLayout((state) => toolRefs(state, shownKey(state)).findLast(({ toolId }) => toolId === READ_TOOL)?.id); // its tab, in front while it is open
  const sessionRef = useRef<HarnessSession | null>(null);
  const listRef = useRef<TranscriptListHandle>(null);
  const frames = useRef(new FrameMetrics());

  useEffect(() => {
    const theme = params.get('theme');
    if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;

    const load = async (name: string, paged: { delayMs: number } | null = null) => {
      const started = performance.now();
      const loaded = await loadFixture(name);
      sessionRef.current?.dispose();
      places.current?.dispose();
      places.current = null;
      setInTab(false);
      frames.current.stop();
      const next = new HarnessSession(loaded, speedRef.current, paged);
      sessionRef.current = next;
      setFixture(name);
      setSession(next);
      setOpened(null);
      setChild(null);
      setError(null);
      await painted();
      return { ms: performance.now() - started, rows: next.rows().length, events: next.eventCount };
    };
    const current = () => {
      if (!sessionRef.current) throw new Error('no fixture loaded');
      return sessionRef.current;
    };
    const api: HarnessApi = {
      load,
      play: (playSpeed) => {
        const { player } = current();
        if (playSpeed !== undefined) {
          player.speed = playSpeed;
          setSpeed(playSpeed);
        }
        frames.current.start();
        player.play();
      },
      pause: () => current().player.pause(),
      step: () => current().player.step(),
      turnId: (n) => current().turnId(n),
      expandAll: async (options) => {
        useTranscriptStore.getState().expandAll(current().key, options);
        await painted();
      },
      expandTurn: async (n) => {
        const session = current();
        const turn = session.turnId(n);
        const divider = session.rows().find((row) => row.id === rowId.divider(turn));
        if (divider?.kind === 'divider' && !divider.expanded) useTranscriptStore.getState().toggleTurn(session.key, turn);
        await painted();
      },
      scrollToTurn: async (n) => {
        const session = current();
        const turn = session.turnId(n);
        listRef.current?.scrollToIndex(session.rows().findIndex((row) => row.turnId === turn), 'start');
        await painted();
      },
      metrics: (): HarnessMetrics => {
        const session = current();
        return {
          frameIntervals: [...frames.current.frameIntervals],
          longTasks: [...frames.current.longTasks],
          rows: session.rows().length,
          domRows: listRef.current?.scrollElement?.querySelectorAll('[data-index]').length ?? 0,
          deriveMs: session.deriveMs,
          lastBatchMs: session.lastBatchMs,
          batches: session.batches,
          following: listRef.current?.following ?? true,
        };
      },
      loadPaged: async (name, delayMs) => {
        const loaded = await load(name, { delayMs });
        await current().attached;
        await painted();
        const session = current();
        const total = session.events.filter((event) => event.kind === 'turn.started' && event.agentId === null).length;
        return { ...loaded, rows: session.rows().length, turns: useTranscriptStore.getState().entries[session.key]?.state.order.length ?? 0, total };
      },
      reach: (n, words) => {
        const session = current();
        const { messageUuid, blockIndex } = typeof n === 'number' ? textOfTurn(session.events, n) : { messageUuid: (n === 'written' ? places.current?.written : null) ?? ('harness-missing-message' as MessageUuid), blockIndex: 0 };
        void goToPlace({ tab: session.key as AppSessionId, machine: ipc.localMachine, place: { message: messageUuid, block: blockIndex, ...(words !== undefined && { words }) } });
      },
      reachEarlier: (n) => {
        const { messageUuid, blockIndex } = textOfTurn(current().events, n);
        void goToPlace({ tab: current().key as AppSessionId, machine: ipc.localMachine, place: places.current!.earlier(messageUuid, blockIndex) });
      },
      readEarlier: (n, of) => {
        const { messageUuid, blockIndex } = textOfTurn(current().events, n);
        openPlace({ machine: ipc.localMachine, place: of === 'nobody' ? places.current!.nobodys(messageUuid) : places.current!.earlier(messageUuid, blockIndex) });
      },
      places: async (state = {}) => {
        const session = current();
        if (places.current === null) {
          places.current = new HarnessPlaces(session);
          flushSync(() => setInTab(true));
        }
        places.current.change(state);
        await painted();
      },
      rowOfText: (n) => {
        const session = current();
        const { messageUuid } = textOfTurn(session.events, n);
        return session.rows().find((row) => row.kind === 'assistant_text' && row.messageUuid === messageUuid)?.id ?? null;
      },
      questions: () => {
        const session = current();
        const state = useTranscriptStore.getState().entries[session.key]?.state;
        return questionCalls(session.events).map(({ call, how }) => {
          const turn = state?.index.toolUses.get(call);
          return { call, row: rowId.question(call), turn: state === undefined || turn === undefined ? 0 : state.order.indexOf(turn) + 1, dismissed: how === 'dismissed' };
        });
      },
      raise: (call) => {
        const session = current();
        const asked = questionCalls(session.events).find((entry) => entry.call === call && entry.how === 'async');
        if (!asked) throw new Error(`no asynchronous question asks by ${call}`);
        flushSync(() => setRealCards(true));
        return raiseQuestion(sessionOfKey(session.key), asked.call, asked.questions);
      },
      transcriptKeys: (on) => flushSync(() => setKeys(on)),
      key: (id) => {
        current();
        const controls = paneControlsIn(document.body);
        if (!controls) throw new Error('no transcript registered its keys (a scene opts in with `transcriptKeys(true)`)');
        PANE_KEYS[id](controls);
      },
    };
    const frameMetrics = frames.current;
    const servesNoPlaces = olderPeer();
    window.__maws_harness = api;
    const initial = params.get('fixture');
    if (initial) {
      void api.load(initial).then(() => {
        if (params.has('speed')) api.play(Number(params.get('speed')));
      }, (reason: unknown) => setError(String(reason)));
    }
    return () => {
      delete window.__maws_harness;
      sessionRef.current?.dispose();
      places.current?.dispose();
      servesNoPlaces();
      frameMetrics.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the API is assigned once per mounted page
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  const run = (action: () => unknown) => {
    try {
      const result = action();
      if (result instanceof Promise) result.catch((reason: unknown) => setError(String(reason)));
    } catch (reason) {
      setError(String(reason));
    }
  };
  const api = () => window.__maws_harness as HarnessApi; // this page assigned it on mount
  const toggleTheme = () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  };

  // Every callback the transcript makes shows as a toast naming it (stable, so the transcript's context never changes).
  const [{ actions, rewind }] = useState(() => toastCallbacks((text) => setToast((previous) => ({ text, n: (previous?.n ?? 0) + 1 })), setOpened));
  const transcriptOf = (session: HarnessSession, className: string) => (
    <Transcript key={session.id} source={session.source} variant="session" actions={actions} rewind={rewind} renderRequest={cards ? exampleRequestCard : realCards ? renderSessionRequest : undefined} handle={listRef} className={className} navigationKeys={keys} />
  );

  return (
    <div className="relative flex h-full flex-col bg-bg text-fg">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-bg-raised px-4 py-2 pl-20 text-ui">
        <select aria-label="Fixture" className="rounded-sm border border-border bg-bg px-2 py-1" value={fixture} onChange={(event) => setFixture(event.target.value)}>
          {FIXTURES.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Speed" className="rounded-sm border border-border bg-bg px-2 py-1" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
          {SPEEDS.map((value) => (
            <option key={value} value={value}>
              {value === 0 ? 'instant' : `${value}×`}
            </option>
          ))}
        </select>
        <HarnessButton onClick={() => run(() => api().load(fixture))}>Load</HarnessButton>
        <HarnessButton onClick={() => run(() => api().play(speed))}>Play</HarnessButton>
        <HarnessButton onClick={() => run(() => api().pause())}>Pause</HarnessButton>
        <HarnessButton onClick={() => run(() => api().step())}>Step</HarnessButton>
        <HarnessButton onClick={() => run(() => api().expandAll())}>Expand all old work</HarnessButton>
        <HarnessButton onClick={toggleTheme}>Theme</HarnessButton>
        <label className="flex items-center gap-1 text-fg-muted">
          <input type="checkbox" checked={cards} onChange={(event) => setCards(event.target.checked)} />
          Request cards
        </label>
        {session && opened && child?.ref !== opened && (
          <HarnessButton onClick={() => setChild({ ref: opened, source: session.childSource(opened) })}>Show child · {opened.name}</HarnessButton>
        )}
        {error && <span className="text-danger">{error}</span>}
      </div>
      {session ? (
        <div className="flex min-h-0 flex-1">
          {reading !== undefined ? <div className="min-w-0 flex-1"><ToolBody key={reading} tab={{ id: reading, toolId: READ_TOOL, pinned: false }} appSessionId={shown} visible /></div> : inTab ? <div className="min-w-0 flex-1"><WithFar tab={session.key as AppSessionId}>{transcriptOf(session, 'h-full')}</WithFar></div> : transcriptOf(session, 'min-w-0 flex-1')}
          {child && (
            <section className="flex w-[44%] min-w-0 flex-col border-l border-border" aria-label="Child transcript" data-harness-child="">
              <div className="flex items-center justify-between border-b border-border bg-bg-raised px-3 py-1 text-ui-sm text-fg-muted">
                <span>Child · {child.ref.name}</span>
                <HarnessButton onClick={() => setChild(null)}>Close child</HarnessButton>
              </div>
              <Transcript key={child.source.key} source={child.source} variant="child" actions={actions} className="min-h-0 flex-1" />
            </section>
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-fg-muted">Choose a fixture and load it.</div>
      )}
      {session && <MetricsOverlay />}
      {toast && (
        <div key={toast.n} role="status" className="pointer-events-none absolute bottom-16 right-4 rounded-md border border-border-strong bg-bg-overlay px-3 py-2 font-mono text-ui-sm text-fg">
          {toast.text}
        </div>
      )}
    </div>
  );
}

// C7's card stands here as an example: what the slot renders when `renderRequest` is supplied.
function exampleRequestCard(slot: Extract<Row, { kind: 'request_slot' }>): ReactNode {
  return (
    <div className="rounded-md border border-accent bg-bg-raised px-3 py-2 text-ui text-fg" data-harness-request-card="">
      Request card (C7) · {slot.requestKind}
      {slot.toolName ? ` · ${slot.toolName}` : ''}
    </div>
  );
}

function toastCallbacks(say: (text: string) => void, open: (ref: SubagentRef) => void): { actions: TranscriptActions; rewind: RewindInterface } {
  return {
    actions: {
      openSubagent: (ref) => {
        say(`openSubagent ${ref.agentId ?? ref.taskId}`);
        open(ref);
      },
      openFullLog: (cell) => say(`openFullLog ${cell.id}`),
      reviewChanges: (turn, path) => say(`reviewChanges ${turn}${path ? ` ${path}` : ''}`),
      openFile: (path, line) => say(`openFile ${path}${line ? `:${line}` : ''}`),
      openExternal: (url) => say(`openExternal ${url}`),
      editAndResubmit: (row) => say(`editAndResubmit ${row.id}`),
      editPrompt: (row) => say(`editPrompt ${row.id}`), // W1
      // E1 start
      openAsk: (_appSessionId, ask) => say(`openAsk ${ask.askId}`),
      openDelivered: (_appSessionId, path) => {
        say(`openDelivered ${path}`);
        return Promise.resolve(null);
      },
      revealDelivered: (_appSessionId, path) => {
        say(`revealDelivered ${path}`);
        return Promise.resolve(null);
      },
      // E1 end
      openSideThread: (_parent, child) => say(`openSideThread ${child}`), // E3
      openSheet: (_appSessionId, questionId) => say(`openSheet ${questionId ?? ''}`), // the question sheet's C3 M4
      openTaskBoard: (task) => say(`openTaskBoard ${task}`), // the Task Board's B3 M3
      // E7 start: a Reply or a Message is announced; no relay store answers it here
      replyToPeer: (_appSessionId, target, text) => {
        say(`replyToPeer ${target.address} ${text}`);
        return Promise.resolve();
      },
      peerReplies: NO_ACTIONS.peerReplies,
      // E7 end
      openArtifact: (_appSessionId, id, version) => say(`openArtifact ${id}${version === undefined ? '' : ` v${version}`}`), // E2
      // E4d start
      openBrowserUrl: (_appSessionId, url) => say(`openBrowserUrl ${url}`),
      // E4d end
      // E4c start
      openBrowserTab: (_appSessionId, tabId) => say(`openBrowserTab ${tabId}`),
      // E4c end
      loadSpill: (spill) => {
        say(`loadSpill ${spill.path}`);
        return Promise.resolve(`(the harness has no spill content for ${spill.path})`);
      },
      // UX wave U3b (M6): an answer's "Fork from here", always available here, named with the message it forks from
      forkFrom: {
        useUnavailable: () => null,
        run: (_appSessionId, rewindTo) => {
          say(`forkFrom ${rewindTo ?? 'the whole conversation'}`);
          return Promise.resolve();
        },
      },
    },
    rewind: {
      canUndo: () => Promise.resolve({ ok: true, reason: null }),
      undo: (turn) => {
        say(`rewind.undo ${turn}`);
        return Promise.resolve();
      },
    },
  };
}

function HarnessButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="rounded-sm border border-border bg-bg px-2 py-1 text-fg hover:bg-bg-hover" onClick={onClick}>
      {children}
    </button>
  );
}

function MetricsOverlay() {
  const [metrics, setMetrics] = useState<HarnessMetrics | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setMetrics(window.__maws_harness?.metrics?.() ?? null), 500);
    return () => clearInterval(timer);
  }, []);
  if (!metrics) return null;
  const recent = metrics.frameIntervals.slice(-120);
  return (
    <div data-harness-metrics="" className="pointer-events-none absolute right-4 top-14 rounded-md border border-border bg-bg-overlay px-3 py-2 font-mono text-ui-sm text-fg-muted">
      <div>frames p95 {percentile(recent, 95).toFixed(1)} ms · max {Math.max(0, ...recent).toFixed(1)} ms</div>
      <div>rows {metrics.rows} · dom {metrics.domRows} · batches {metrics.batches}</div>
      <div>derive {metrics.deriveMs.toFixed(1)} ms · batch {metrics.lastBatchMs.toFixed(2)} ms</div>
      <div>{metrics.following ? 'following' : 'reading'}</div>
    </div>
  );
}
