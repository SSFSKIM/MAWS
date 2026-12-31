// A far window as its tab shows it (RW10 P3 to P5): the transcript's own rows, drawn at rest and with nothing in them that
// acts, under one quiet line that says what this is, with the way back to now standing on it at all times. What reads
// stays: copying, links, a file or an agent's transcript, each as history of this conversation and never by way of what the
// tab shows.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { formatDate } from '@shared/app/date-format';
import type { AgentId, AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { usePromptAuthor } from '../../sessions/share/reader';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { selectWaitingRequests, useAttention } from '../../stores/attention';
import { useTranscriptStore } from '../../stores/transcript';
import { Mark } from '../../ui/Mark';
import { QuietSpinner } from '../../ui/spinner';
import { VOLATILE } from '../../lane-a/view/keep-place';
import { silentWords } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { ipcLoadSpillOver } from '../source/ipc';
import { jobRef } from '../../tools/agents/model/task-graph';
import { openInlineLog, openLog } from '../../tools/agents/log/LogTool';
import { linkWordsNow, useLinkWords } from '../../app/machine-mark';
import { machineFor } from '../../ipc/machine';
import { nameOfRow } from '../model/keys';
import { messageOf } from '../model/said';
import { NO_ACTIONS, type TranscriptActions } from '../view/context';
import { FindBeyondProvider } from '../view/find-beyond';
import { useRegisteredActions } from '../view/registry';
import { mountedList, transcriptScrollOf, type TranscriptScroll } from '../view/scroll-carry';
import { Transcript, type TranscriptListHandle } from '../view/Transcript';
import { LIVE_LINE_ALONE, useViewLane } from '../view/TranscriptSlot';
import { beyondOf } from './beyond';
import { FAR, noPlaceWords } from './copy';
import { conversationIn, goToAgent, listedTitleOf, nameOfMachine, sessionReading } from './go';
import { handOver, rowsInView, seamAt } from './seam';
import { closeFarAgent, discard, lastOf, leaveFar, NO_FAR, setFar, useFar, type FarOpen } from './store';
import { historyHost } from './ask';
import { ResultWindow } from './ResultButton';
import { FarWindow, type BeingRead } from './window';

const NEAR_PX = 800; // of the window's end: what comes after is asked for, so that a reader seldom meets it
const INTENT_MS = 1_000; // a scroll this soon after the reader's own hand is theirs, its glide included
const AGAIN_MS = 80; // between two tries at a handover, each of which lays the present out
const HEARD_MS = 700; // the present has something new: the transcript has it a moment later
const DOWN_KEYS = new Set(['ArrowDown', 'PageDown', 'End', ' ']);

/** What the row at the top of the reader's view is of. */
function beingRead(window: FarWindow, list: TranscriptListHandle | null): BeingRead | null {
  const state = useTranscriptStore.getState().entries[window.key]?.state;
  if (state === undefined || !list?.scrollElement) return null;
  for (const { id } of rowsInView(list.scrollElement)) {
    const name = nameOfRow(id);
    if (name === null) continue;
    const [kind, rest] = [name.slice(0, name.indexOf(':')), name.slice(name.indexOf(':') + 1)];
    if (kind === 'user') return { message: rest as MessageUuid };
    const { events } = window.held;
    const block = events.find((each) => each.kind === 'assistant.block.complete' && (kind === 'call' ? each.block.type === 'tool_use' && each.block.id === rest : `${each.apiMessageId}:${each.blockIndex}` === rest));
    const event = block ?? events.find((each) => kind === 'call' && each.kind === 'tool.use' && each.toolUseId === rest);
    const message = event === undefined ? null : messageOf(event);
    if (message !== null) return { message, ...(block?.kind === 'assistant.block.complete' && { block: block.blockIndex }) };
  }
  return null;
}

/**
 * Reads the window on as the reader comes near its end, and hands them to the present where it can take its place.
 * `apart`: the window holds the last thing written and can't be shown to go on in the present.
 */
function useOnwards(tab: string, window: FarWindow, root: React.RefObject<HTMLElement | null> | null, list: React.RefObject<TranscriptListHandle | null>, handsOver: boolean): boolean {
  const { end, loadingNewer } = useStore(window.state);
  const rows = useTranscriptStore((state) => state.entries[window.key]?.rows);
  const [apart, setApart] = useState(false);
  const left = useRef<TranscriptScroll | null>(null); // where the present's reader was, before a try moved it
  const look = useRef<(moving: boolean) => void>(() => {});
  useLayoutEffect(() => {
    let last = -Infinity;
    look.current = (moving) => {
      const scroller = list.current?.scrollElement;
      if (!scroller) return;
      const gap = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      const state = window.state.getState();
      if (gap <= NEAR_PX && !state.end && !state.loadingNewer) window.loadNewer();
      if (!handsOver || !root?.current) return;
      const now = performance.now();
      if (moving && now - last < AGAIN_MS) return;
      if (!moving && !state.end) return setApart(false);
      const { seam, row } = seamAt(tab, window, scroller);
      if (seam === 'joined' && row !== null && moving) {
        last = now;
        const place = left.current ?? mountedList(tab)?.now() ?? null;
        left.current = null; // the window goes inside this call, where the present takes over
        if (handOver(tab, window, root.current, scroller, row)) return;
        left.current = place;
      }
      setApart(state.end && (seam === 'apart' || (seam === 'joined' && gap <= 2)));
    };
  });
  // The present as its reader left it, where a try moved it and it was not they who went on in it
  useEffect(() => () => {
    const place = left.current;
    if (place !== null) mountedList(tab)?.bring(place);
  }, [tab]);
  useEffect(() => {
    const scroller = list.current?.scrollElement;
    if (!scroller) return;
    let intent = -Infinity;
    let before = scroller.scrollTop;
    let touch: number | null = null;
    const on = (down: boolean) => {
      intent = down ? performance.now() : -Infinity;
      if (down && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2) look.current(true); // there is no further to scroll
    };
    const wheel = (event: WheelEvent) => event.deltaY !== 0 && on(event.deltaY > 0);
    const key = (event: KeyboardEvent) => on(DOWN_KEYS.has(event.key) && !event.shiftKey);
    const touchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? null;
      if (y !== null && touch !== null && y !== touch) on(y < touch);
      touch = y;
    };
    const touchEnd = () => (touch = null);
    let dragging = false;
    const press = (event: PointerEvent) => (dragging = event.target === scroller);
    const release = () => (dragging = false);
    const scrolled = () => {
      const down = scroller.scrollTop > before;
      before = scroller.scrollTop;
      look.current(down && (dragging || performance.now() - intent < INTENT_MS));
    };
    const passive = { passive: true } as const;
    scroller.addEventListener('scroll', scrolled, passive);
    scroller.addEventListener('wheel', wheel, passive);
    scroller.addEventListener('keydown', key);
    scroller.addEventListener('touchmove', touchMove, passive);
    scroller.addEventListener('touchend', touchEnd, passive);
    scroller.addEventListener('pointerdown', press, passive);
    addEventListener('pointerup', release, passive);
    return () => {
      scroller.removeEventListener('scroll', scrolled);
      scroller.removeEventListener('wheel', wheel);
      scroller.removeEventListener('keydown', key);
      scroller.removeEventListener('touchmove', touchMove);
      scroller.removeEventListener('touchend', touchEnd);
      scroller.removeEventListener('pointerdown', press);
      removeEventListener('pointerup', release);
    };
  }, [list]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => look.current(false)); // once the list has laid out what came
    return () => cancelAnimationFrame(frame);
  }, [rows, end, loadingNewer]);
  // At its end, what the present hears next is soon written: it is read on, while the reader is there to see it
  useEffect(() => {
    if (!end || !root) return; // the panel child has no present to follow
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = useTranscriptStore.subscribe((state, before) => {
      if (state.entries[tab]?.rows === before.entries[tab]?.rows || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const scroller = list.current?.scrollElement;
        if (scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= NEAR_PX) window.loadNewer();
      }, HEARD_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [end, tab, window, list, root]);
  return handsOver && end && apart;
}

function Down() {
  return (
    <Mark className="size-3.5">
      <path d="M10 3v13.4M3.9 10.3l6.1 6.2 6.1-6.2" strokeWidth="2" />
    </Mark>
  );
}

/** The way back, with what is there now: a request that waits comes before new messages. */
function BackToNow({ tab }: { tab: AppSessionId }) {
  const mark = useFar((state) => state.tabs[tab]?.mark ?? null);
  const waits = useAttention((state) => selectWaitingRequests(state, tab).length > 0);
  const last = useTranscriptStore((state) => state.entries[tab]?.rows.findLast((row) => !VOLATILE.test(row.id))?.id ?? null);
  // a tab opened for the place alone: what its transcript first shows is not new
  useEffect(() => {
    if (mark === null && last !== null) setFar(tab, { mark: lastOf(tab) });
  }, [mark, last, tab]);
  const says = waits ? 'waiting' : mark !== null && last !== mark ? 'new' : 'now';
  return (
    <button type="button" className="far-now" data-says={says} aria-label={says === 'now' ? undefined : `${says === 'waiting' ? FAR.waiting : FAR.newMessages}. ${FAR.back}`} onClick={() => leaveFar(tab)}>
      {says === 'waiting' ? FAR.waiting : says === 'new' ? FAR.newMessages : FAR.back}
      <Down />
    </button>
  );
}

function useHistoryActions(tab: string, session: AppSessionId | null, window: FarWindow, presents: boolean, inPanel = false) {
  const registered = useRegisteredActions();
  // P5: what is opened from here is this conversation's history. A file goes by the session's own id and folder where the
  // session is in this conversation, and is its name otherwise; an agent's transcript opens over this window
  return useMemo<TranscriptActions>(() => ({
    ...NO_ACTIONS,
    openExternal: (url, _, options) => registered.openExternal(url, session, { ...options, machine: window.machine }),
    ...(!inPanel && { openSubagent: (ref) => void goToAgent(tab, window, ref) }),
    ...(presents && {
      openFile: (path, line, _, options) => registered.openFile(path, line, session, options),
    }),
    loadSpill: (spill) => ipcLoadSpillOver(ipc, window.machine as MachineRef, window.held.branch)(spill),
    openFullLog: (cell) => {
      const { detail } = cell;
      if (detail.kind === 'edit' && presents) return registered.openFile(detail.filePath, detail.hunks[0]?.newStart, session);
      const spill = 'spill' in detail ? detail.spill : null;
      if (!spill) return openInlineLog(session, cell);
      if (spill.ref) openLog(session, spill.path, cell.label, { ...spill.ref, branch: window.held.branch }, window.machine as MachineRef);
    },
    outputAction: () => output => {
      const ref = jobRef({ ...output, branch: window.held.branch });
      if (ref) openLog(session, output.path, output.title, ref, window.machine as MachineRef);
    },
  }), [registered, tab, session, window, presents, inPanel]);
}

// A finished child or one known only from disk has no live subscription to carry its old rows. Start at
// its own end and page through history, with no actions on the tab's current session.
export function EndedAgent({ tab, machine, conversation, agent }: { tab: AppSessionId; machine: MachineRef; conversation: SessionId; agent: AgentId }) {
  const [shown, show] = useState<FarWindow | string | null>(null);
  useEffect(() => {
    let closed = false;
    let source: FarWindow | null = null;
    let stop: (() => void) | undefined;
    const ask = async () => {
      const heard = await historyHost().ask(machine, { of: { conversation }, from: { end: true }, agent });
      if (closed) return;
      if (heard.is === 'reading') {
        show(null);
        const timer = setTimeout(() => void ask(), 500);
        stop = () => clearTimeout(timer);
      } else if (heard.is === 'away') {
        const name = nameOfMachine(machine);
        show(FAR.away(linkWordsNow(machine, name) ?? silentWords(name)));
        stop = historyHost().back(machine, () => void ask());
      } else if (heard.is === 'window') {
        // A non-exact ask can resolve to the host's verified continuation. Page the identity it admitted.
        source = new FarWindow(machine, heard, { agent });
        show(source);
      } else show(noPlaceWords(heard.is === 'older' ? 'older' : 'agent', nameOfMachine(machine)));
    };
    void ask();
    return () => {
      closed = true;
      stop?.();
      if (source) discard(source);
    };
  }, [agent, machine, conversation]);
  if (!shown) return <QuietSpinner label={FAR.loading} />;
  if (typeof shown === 'string') return <p role="status" className="m-0 flex-1 px-4 py-3 text-ui-sm text-fg-muted">{shown}</p>;
  return <ChildHistory tab={tab} window={shown} />;
}

function ChildHistory({ tab, window }: { tab: AppSessionId; window: FarWindow }) {
  const { list } = useHistoryReader(tab, window, null, null, false);
  const actions = useHistoryActions(tab, tab, window, false, true);
  const state = useStore(window.state);
  const machine = nameOfMachine(window.machine);
  const link = useLinkWords(window.machine as MachineRef, machine);
  return (
    <ResultWindow.Provider value={window}>
      {(state.lost || state.away) && <p role="status">{state.lost ? noPlaceWords(state.lost, machine) : FAR.away(link ?? silentWords(machine))}</p>}
      <Transcript source={window} place={window.key} variant="child" actions={actions} acts="none" atRest browserActivity={false} className="min-h-0 flex-1"
        handle={list} history={{ foot: state.loadingNewer ? <QuietSpinner label={FAR.loading} /> : null }} />
    </ResultWindow.Provider>
  );
}

// Both history readers anchor a renewed window to the visible row and page back towards the end. Only a
// window over a tab has a root to focus and a present it can hand the reader to.
function useHistoryReader(tab: string, window: FarWindow, landing: FarOpen['landing'], root: React.RefObject<HTMLElement | null> | null, handsOver: boolean) {
  const { key } = window;
  const list = useRef<TranscriptListHandle>(null);
  const phase = useTranscriptStore((store) => store.entries[key]?.phase);
  const apart = useOnwards(tab, window, root, list, handsOver);
  useLayoutEffect(() => window.readBy(() => beingRead(window, list.current)), [window]);
  useEffect(() => {
    const { setLive } = useTranscriptStore.getState();
    setLive(key, false);
    return () => setLive(key, null);
  }, [key]);
  // Once its rows are there, before they are drawn: at the place, or at its end; or where the reader left it for an agent's
  const landed = useRef(false);
  useLayoutEffect(() => {
    if (phase !== 'live' || landed.current) return;
    landed.current = true;
    const store = useTranscriptStore.getState();
    const view = landing?.view ?? store.entries[tab]?.state.ui.view;
    if (view !== undefined) store.setView(key, view);
    if (transcriptScrollOf(key) !== null) return void root?.current?.focus({ preventScroll: true });
    if (landing?.found !== undefined) {
      store.jumpTo(key, landing.found.target, { align: 'center', ...(landing.found.turnId !== null && { turnId: landing.found.turnId }), focus: false });
      return void root?.current?.focus({ preventScroll: true });
    }
    if (landing !== null && store.landAt(key, landing, { near: true })) return;
    list.current?.scrollToIndex((store.entries[key]?.rows.length ?? 1) - 1, 'end');
    root?.current?.focus({ preventScroll: true });
  }, [phase, key, landing, tab, root]);

  return { list, apart };
}

function FarWindowView({ tab, session, shown, agent }: { tab: string; session: AppSessionId | null; shown: FarOpen; agent: boolean }) {
  const { window, landing } = shown;
  const { key } = window;
  const root = useRef<HTMLElement>(null);
  const state = useStore(window.state);
  const beyond = useMemo(() => beyondOf(tab, window), [tab, window]);
  const ownerLane = useViewLane(session);
  const promptAuthor = usePromptAuthor(session);
  const now = useSessions(() => (session === null ? null : conversationIn(session)));
  const machine = nameOfMachine(window.machine);
  const link = useLinkWords(window.machine as MachineRef, machine);
  const ended = state.session.is === 'ended';
  const presents = !ended && session !== null && window.held.conversation === now && window.machine === machineFor(session); // the present is of the same conversation, on the same machine, and lives
  const { list, apart } = useHistoryReader(tab, window, landing, root, presents && !agent);
  const actions = useHistoryActions(tab, session, window, presents);

  const back = useCallback(() => leaveFar(tab), [tab]);
  const other = session !== null && now !== null && window.held.conversation !== now;
  // in a tab of its own: the session that is in this conversation again, or still
  const again = useSessions(() => (session === null && !agent ? sessionReading(window) : null));
  const title = useSessions(() => (again === null ? null : listedTitleOf(again)));
  const over = state.session.is === 'ended' && !other && again === null ? state.session : null; // of a session's earlier conversation, that it isn't this one says more
  const heading = agent ? FAR.headingAgent(shown.title) : other ? FAR.headingOther : over !== null || session === null ? FAR.headingEnded(title ?? over?.title ?? null) : FAR.heading;
  const where = over !== null ? FAR.ended(over.at === null ? null : formatDate(Date.parse(over.at)), machine) : session === null || window.machine !== machineFor(session) ? FAR.on(machine) : null;
  const trouble = state.lost !== null ? noPlaceWords(state.lost, machine) : state.away ? FAR.away(link ?? silentWords(machine)) : null;
  const foot = (
    <div className="far-foot thread-column">
      {!agent && state.end && (other || apart) ? (
        <div className="transcript-boundary" data-far-foot="">
          <span className="transcript-boundary-rule" aria-hidden="true" />
          <button type="button" className="far-goes-on" onClick={back}>{other ? FAR.startedOver : FAR.goesOn}</button>
          <span className="transcript-boundary-rule" aria-hidden="true" />
        </div>
      ) : state.loadingNewer ? <div className="flex justify-center pt-3"><QuietSpinner label={FAR.loading} /></div> : null}
    </div>
  );
  return (
    <section ref={root} tabIndex={-1} aria-label={heading} className="far" data-far={agent ? 'agent' : ended ? 'ended' : 'window'}>
      <header className="far-heading">
        <div className="thread-column">
          {agent && <button type="button" className="far-back-up" onClick={() => closeFarAgent(tab)}>‹ {FAR.backToConversation}</button>}
          <h2>{heading}</h2>
          {where !== null && <span className="min-w-0 truncate">{where}</span>}
          <span role="status" data-far-note="">{trouble ?? (over !== null && session === null && !agent ? FAR.goesOnAt(machine) : null)}</span>
          {again !== null && <button type="button" className="far-back-up" onClick={() => useLayout.getState().goToChat(again)}>{FAR.openSession}</button>}
        </div>
      </header>
      <ResultWindow.Provider value={window}><FindBeyondProvider value={beyond}>
        <Transcript
          source={window}
          place={key}
          variant={window.agentId === undefined ? 'session' : 'child'}
          actions={actions}
          acts="none"
          atRest
          browserActivity={false}
          className="flex-1"
          handle={list}
          ownerLane={ownerLane}
          promptAuthor={promptAuthor}
          summaries={LIVE_LINE_ALONE}
          navigationKeys
          history={{ foot }}
        />
      </FindBeyondProvider></ResultWindow.Provider>
      {session !== null && <BackToNow tab={session} />}
    </section>
  );
}

/** `session`: whose present is under it; null in a tab of the conversation's own, which has nothing to go back to. */
export function FarView({ tab, session }: { tab: string; session: AppSessionId | null }) {
  const { open, agent } = useFar((state) => state.tabs[tab] ?? NO_FAR);
  // What brings the person to something in the present brings the present back: a message they sent, a jump to one of its rows
  useEffect(() => {
    const at = () => {
      const entry = useTranscriptStore.getState().entries[tab];
      return { sent: entry?.sendFollowRequest ?? 0, jump: entry?.jump != null && entry.jump.reissued !== true ? entry.jump.nonce : null };
    };
    let was = at();
    return useTranscriptStore.subscribe((state, before) => {
      if (state.entries[tab] === before.entries[tab]) return;
      const is = at();
      const called = is.sent > was.sent || (is.jump !== null && is.jump !== was.jump);
      was = is;
      if (called) leaveFar(tab);
    });
  }, [tab]);
  const shown = agent ?? open;
  return shown === null ? null : <FarWindowView key={shown.window.key} tab={tab} session={session} shown={shown} agent={agent !== null} />;
}
