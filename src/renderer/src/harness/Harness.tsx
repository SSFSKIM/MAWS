// The transcript harness page (`#transcript`): plays a fixture into the real Transcript at an adjustable speed, with a
// fixture picker, playback controls, "expand all old work", a theme toggle, a metrics overlay, and toasts naming every
// action the transcript calls (C7 and C8 are absent here), and assigns `window.__maws_harness` for Playwright. Two
// examples of what C7 and C8 do with the public surface: "Request cards" docks an example card in every pending
// request's slot through `renderRequest`, and after a subagent row is opened, "Show child" mounts a second Transcript
// with `variant: 'child'` over that agent's own events (C8's drill-in). UX wave U1b: once the page is asked to raise one
// of a fixture's asynchronous questions (`raise`, as a terminal session's bridge raises one), the transcript draws its
// requests through the real card's renderer, so the waiting question's form stands in the row of its call (Proof 3,
// `synthetic/questions`). UX wave U2b (M6): `foldsFile` hands the transcript the runs of a to-human folds file as its stored
// summaries, as the session's slot hands it what the window read of the mod's file, so a scene measures the labelled
// record lines. UX wave U3b, landing 2 (M11): once a scene asks (`transcriptKeys`), the session's transcript opts into the
// transcript keys as a session pane's does, and `key` runs one on it as the app's handler would (its find bar, its prompt
// steps and arrows); until then it is mounted as before, so the measured scenes that compare base and landing read the
// same mount; `deriveTurn` times one turn's derivation for the measured scenes of find.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { AppSessionId, AttentionId, MessageUuid } from '@shared/graph/ids';
import { storedRunsOf, type StoredRun } from '@shared/owner/folds'; // UX wave U2b
import { renderSessionRequest } from '../request-card'; // UX wave U1b
import { useTranscriptStore } from '../stores/transcript';
import { expandedTurnRows } from '../transcript/model/derive'; // UX wave U3b, landing 2 (M11)
import { warmCodeAtIdle } from '../transcript/view/markdown/warm-up'; // UX wave U3b, landing 2
import { rowId } from '../transcript/model/keys';
import type { CellId, Row, RowId, SubagentRef, TurnId } from '../transcript/model/rows';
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
import { lowerQuestion, questionCalls, raiseQuestion } from './questions'; // UX wave U1b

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

const noMoments = () => undefined; // the harness has no folds store to tell of a moment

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
  const [stored, setStored] = useState<readonly StoredRun[] | null>(null); // UX wave U2b: the folds file's runs, if one was handed in
  const [keys, setKeys] = useState(false); // UX wave U3b, landing 2 (M11): the transcript keys, once a scene opts in
  const summaries = useMemo(() => (stored === null ? undefined : { stored, moved: noMoments }), [stored]); // `moved` as the product hands it, so its per-change watch is inside the measured reading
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
      frames.current.stop();
      const next = new HarnessSession(loaded, speedRef.current, paged);
      sessionRef.current = next;
      setFixture(name);
      setSession(next);
      setOpened(null);
      setChild(null);
      setError(null);
      setStored(null);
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
      seek: (seq) => current().player.seek(seq),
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
      scrollToRow: async (id, align) => {
        const index = current().rows().findIndex((row) => row.id === id);
        if (index < 0) throw new Error(`no drawn row ${id}`);
        listRef.current?.scrollToIndex(index, align);
        await painted();
      },
      jumpTo: (id, turn) => {
        useTranscriptStore.getState().jumpTo(current().key, id as RowId | CellId, { align: 'center', focus: false, ...(turn !== null && { turnId: turn as TurnId }) });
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
      reach: (n) => {
        const session = current();
        const anchor = n === 'missing' ? { messageUuid: 'harness-missing-message' as MessageUuid, blockIndex: 0 } : textOfTurn(session.events, n);
        void useTranscriptStore.getState().reachMessage(session.key, anchor);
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
      lower: (id) => lowerQuestion(sessionOfKey(current().key), id as AttentionId),
      foldsFile: (text) => {
        current();
        const runs = storedRunsOf(text);
        flushSync(() => setStored(runs ?? []));
        return runs === null ? null : runs.length;
      },
      transcriptKeys: (on) => flushSync(() => setKeys(on)),
      key: (id) => {
        current();
        const controls = paneControlsIn(document.body);
        if (!controls) throw new Error('no transcript registered its keys (a scene opts in with `transcriptKeys(true)`)');
        PANE_KEYS[id](controls);
      },
      deriveTurn: (n) => {
        const session = current();
        const state = useTranscriptStore.getState().entries[session.key]?.state;
        if (!state) throw new Error('the session is not attached');
        const started = performance.now();
        expandedTurnRows(state, session.turnId(n));
        return performance.now() - started;
      },
      topInset: async (px) => {
        listRef.current?.setTopInset(px);
        await painted();
      },
      revealFound: async ({ target, turn, row, scope, nth, query }) => {
        const [{ revealMatch, DOM_GEOMETRY }, { rangesIn, scopeIn }, { fold }] = await Promise.all([import('../transcript/view/find/reveal'), import('../transcript/view/find/scope'), import('../transcript/model/find')]);
        api.jumpTo(target, turn);
        const list = listRef.current;
        if (list === null) throw new Error('no transcript list');
        const folded = fold(query).folded;
        const resolve = () => {
          const element = list.scrollElement?.querySelector(`[data-row-id="${CSS.escape(row)}"]`) ?? null;
          const part = element === null ? null : scopeIn(element, scope);
          return part === null ? null : (rangesIn(part, folded)[nth] ?? null);
        };
        // as find's jump does (`goTo`): a frame after the store's jump, so the list has applied it, then the range looked
        // up at each of at most three frames (`REVEAL_FRAMES`)
        let found = false;
        for (let tries = 0; tries < 3 && !found; tries += 1) {
          await nextFrame();
          found = resolve() !== null;
        }
        if (!found) return null;
        // the tops the reveal itself reads, noted as it reads them: no reading of its own inside the timed window
        const tops: number[] = [];
        const geometry = { ...DOM_GEOMETRY, rect: (range: Range) => {
          const rect = DOM_GEOMETRY.rect(range);
          tops.push(rect === null ? Number.NaN : Math.round(rect.top * 10) / 10);
          return rect;
        } };
        const revealed = await revealMatch(resolve, { list, disclosures: { isOpen: () => true, open: () => {} }, frame: nextFrame, settle: async () => false, stale: () => false, geometry });
        return revealed === null ? null : { ...revealed, tops };
      },
      highlightWarm: () => warmCodeAtIdle(),
      drawnWords: async (id) => {
        const { drawnWordsOf } = await import('../transcript/view/find/words'); // find's chunk, loaded as the bar loads it
        const row = current().rows().find((drawn) => drawn.id === id);
        if (!row) throw new Error(`no drawn row ${id}`);
        const started = performance.now();
        drawnWordsOf(row, null);
        return performance.now() - started;
      },
    };
    const frameMetrics = frames.current;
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
          <Transcript key={session.id} source={session.source} variant="session" actions={actions} rewind={rewind} renderRequest={cards ? exampleRequestCard : realCards ? renderSessionRequest : undefined} handle={listRef} className="min-w-0 flex-1" ownerLane={session.ownerLane} summaries={summaries} navigationKeys={keys} />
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
    <div className="pointer-events-none absolute right-4 top-14 rounded-md border border-border bg-bg-overlay px-3 py-2 font-mono text-ui-sm text-fg-muted">
      <div>frames p95 {percentile(recent, 95).toFixed(1)} ms · max {Math.max(0, ...recent).toFixed(1)} ms</div>
      <div>rows {metrics.rows} · dom {metrics.domRows} · batches {metrics.batches}</div>
      <div>derive {metrics.deriveMs.toFixed(1)} ms · batch {metrics.lastBatchMs.toFixed(2)} ms</div>
      <div>{metrics.following ? 'following' : 'reading'}</div>
    </div>
  );
}
