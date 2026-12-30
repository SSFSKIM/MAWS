// The side sheet (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; S12; the composite's §8.1): a
// session's question sheet as a tool of the side column (the charter's X5), one per session, not pinnable, offered from
// "+", titled "Sheet" with the count of its open questions beside it. It draws the composite's X5 `SessionSheet` over
// the window's store (the model while it is visible, the memory every mount of the session shares) and the app's host;
// with no record of the session on this Mac, the empty sheet.
//
// O-17, kept: nothing but a person's act adds or activates it. `openSheet` is the one way in (a row's Open, a line of
// the "Waiting for you" card, a notice's button, Needs you, all through the transcript actions' `openSheet`), and "+".
// A record that appears, a question added and a `sheet.changed` leave the side column as it was.
//
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md Z16): a session of
// another machine opens its sheet where that machine's roster entry lists `rl2.sheet`, and opens nothing where it does
// not, as before; its tab counts the open questions of the sheet Z13 finds.
//
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a session the engine continued in its
// background host can hold two sheet records, the old session's and its successor's, each reachable: an open that names
// a record (a line's item) shows that one, and an open that names none the session's own (the record's current engine
// session's, `selectSheetSession`).
//
// The question sheet's C8 (N23): after a fallback the session holds the record that fell back beside its successor's own,
// and the successor's is the one shown; no call of the successor names the other, and the reader's entries name no call.
// So the side sheet lists the session's other records on this Mac, each an entry keyed by its storage session with the
// overview's counts, by the overview's rule, and an entry shows its record.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';
import { Mark } from '../../ui/Mark';
import { Standing, type StandingState } from '../../ui/standing';
import { useMachineMark } from '../../app/machine-mark';
import { awayFrom } from '../../panel/session-standing';
import { useShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { panelHost, setTitle, usePanelHost } from '../../panel/host';
import type { PanelTool, PanelToolContext, PanelToolInit } from '../../panel/tool';
import { sideGroups, surfaceSession } from '../../panel/surface-model';
import { useLayout } from '../../stores/layout';
import { mainInView, sideInView } from '../../stores/spaces';
import { countsOf, listed, SessionSheet, SHEET_WORDS } from '../../sheet';
import { useMachines } from '../../stores/machines';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { selectSheetMemory, selectSheetSessions, selectSheetSummary, useSheets } from '../../stores/sheet';
import { SHEET_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { sheetKnownOf, useSheetKnown } from './known';
import { showInMain } from './in-main';
import { KeptSheet } from './KeptSheet';
import { useDrawnBeside, useSheetOwner } from './owner';
import { drawsStored, storedOn, storedRecord, storedSummary, waitingOn } from './stored';
import { shownSheet, useSessionSheet } from './use-session-sheet';

export const SHEET_TOOL_ID = 'sheet';

export interface SheetToolParams {
  at?: string; // a question's id: the sheet shows its card and puts the keyboard on it
  session?: string; // board 940: the sheet key of the record the question is on, where the opener's item names one
}

// The last question asked for, how many asks so far, and whether it was used: an ask is used once for the tab's
// lifetime, not once a mount, so the body mounting again when the tab is shown again moves nothing.
type Focus = { id: string; request: number; used: boolean } | null;

export interface SheetToolState {
  appSessionId: AppSessionId | null;
  focus: StoreApi<Focus>; // the last question asked for, pending until its card exists, then used
  sheet: StoreApi<string | null>; // board 940: the record the last open named; null, the session's own
  stop(): void;
}

function SheetIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <rect x="3.1" y="2.25" width="13.8" height="15.5" rx="3" />
      <path d="M7.6 7.65a2.45 2.45 0 1 1 3.8 2.12c-.92.56-1.4.98-1.4 1.85M10 14.4h.01" strokeWidth="1.9" />
    </Mark>
  );
}

// `at` as an add gave it; a restored tab has no params (the tool persists none)
const ask = (focus: StoreApi<Focus>, at: unknown) => {
  if (typeof at === 'string') focus.setState({ id: at, request: (focus.getState()?.request ?? 0) + 1, used: false }, true);
};

// The tab's suffix, the count of the shown sheet's open questions (none at zero), kept while the tab lives, shown or not.
function followCount(appSessionId: AppSessionId | null, instanceId: string, sheet: StoreApi<string | null>): () => void {
  let told: string | null | undefined;
  const tell = () => {
    const state = useSheets.getState();
    const attention = useAttention.getState();
    const session = appSessionId === null ? sheet.getState() : shownSheet(state, appSessionId, sheetKnownOf(appSessionId), sheet.getState(), storedOn(attention, appSessionId));
    // H8: of a sheet the store draws, what waits on this row, whichever road tells of it
    const open = appSessionId !== null && session !== null && storedRecord(attention, session) !== null ? waitingOn(attention, appSessionId, session) : (selectSheetSummary(state, session)?.open ?? 0);
    const next = open > 0 ? String(open) : null;
    if (next === told) return;
    told = next;
    setTitle(instanceId, next);
  };
  queueMicrotask(tell); // the tab is the host's once createState returns
  // C6.2: the sheet's key turns on the session's listed lane and its record's engine session as well as the summaries
  const offSheets = useSheets.subscribe(tell);
  const offSessions = useSessions.subscribe(tell);
  const offAttention = useAttention.subscribe(tell);
  const offShown = sheet.subscribe(tell);
  return () => {
    offSheets();
    offSessions();
    offAttention();
    offShown();
  };
}

const SCROLL = 'flex h-full min-h-0 flex-col bg-bg text-ui text-fg';

// Why the tab has no sheet to draw (the right sidebar's design, Binding 8): another machine's session has its sheet from
// that machine alone, which may be away, may not send sheets, or may not have answered yet.
const STANDING = {
  open: 'Open a session to see its questions',
  reading: 'Reading the questions of this session',
  returns: 'Questions open again when it is back.',
  unreadable: 'This session’s questions can’t be shown here',
  notServed: (machine: string) => `Questions of sessions on ${machine} can’t be shown here`,
  update: (machine: string) => `MAWS on ${machine} does not send them. Update MAWS there, or open the session on ${machine}.`,
} as const;

function useNoSheet(appSessionId: AppSessionId, shown: 'none' | 'unreadable' | 'reading' | 'sheet'): StandingState {
  const mark = useMachineMark(isAddress(appSessionId) ? appSessionId : addressOf(ipc.localMachine, appSessionId));
  const capabilities = useMachines((s) => s.machines.get(mark.machine)?.capabilities);
  const heard = useSheets((s) => s.remote.has(mark.machine));
  if (shown === 'unreadable') return { kind: 'not-offered', title: STANDING.unreadable, why: SHEET_WORDS.unreadable };
  if (!mark.local && mark.offline) return awayFrom(mark, STANDING.returns);
  if (shown === 'reading') return { kind: 'reading', what: STANDING.reading };
  if (!mark.local && capabilities !== undefined) {
    if (!capabilities.includes(SHEET_CAPABILITY)) return { kind: 'not-offered', title: STANDING.notServed(mark.name), why: STANDING.update(mark.name) };
    if (!heard) return { kind: 'reading', what: STANDING.reading };
  }
  return { kind: 'nothing', title: SHEET_WORDS.empty };
}

// Whether the tab is in view now: its session's space is shown, and the tab is in front where it stands there, in the main
// area or in a group of the side column (whose groups stay saved while another session is shown).
function tabInView(appSessionId: AppSessionId, tabId: string): boolean {
  const layout = useLayout.getState();
  if (surfaceSession(layout) !== appSessionId) return false;
  if (mainInView(layout).some((tab) => tab.id === tabId)) return true;
  const groups = sideGroups(layout, appSessionId);
  return !groups.hidden && (groups.upper.shown?.id === tabId || groups.lower?.shown?.id === tabId);
}

// C8: the session's records other than the one shown, each an entry by its sheet key (above): this Mac's by their
// summaries here, another machine's by that machine's (the branch review: a conversation that moved there keeps both)
function OtherSheets({ appSessionId, shown, onShow }: { appSessionId: AppSessionId; shown: string | null; onShow(session: string): void }) {
  const known = useSheetKnown(appSessionId);
  const keys = useSheets((s) => selectSheetSessions(s, appSessionId, known).filter((key) => key !== shown).join('\n'));
  const summaries = useSheets((s) => s.summaries);
  const remote = useSheets((s) => s.remote);
  const stored = useAttention((s) => storedOn(s, appSessionId).join('\n')); // H8: a record only the store has
  const all = [...new Set([...keys.split('\n'), ...stored.split('\n')])].filter((key) => key !== '' && key !== shown);
  const others = all.flatMap((key) => {
    const summary = selectSheetSummary({ summaries, remote }, key) ?? storedSummary(key);
    return summary !== null && listed(summary) ? [{ key, summary }] : [];
  });
  if (others.length === 0) return null;
  return (
    <nav aria-label={SHEET_WORDS.moved.others} data-sheet-others="" className="flex min-w-0 shrink-0 flex-col gap-0.5 border-b border-border px-3 py-2">
      {others.map(({ key, summary }) => (
        <button
          key={key}
          type="button"
          data-sheet-other={key}
          onClick={() => onShow(key)}
          className="flex min-w-0 items-baseline gap-2 rounded-sm px-1.5 py-0.5 text-left text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover focus-visible:outline-2"
        >
          <span className="shrink-0 text-fg">{SHEET_WORDS.overview.untitled(summary.session)}</span>
          <span className="min-w-0 truncate">{countsOf(summary)}</span>
        </button>
      ))}
    </nav>
  );
}

function SheetBody({ appSessionId, tabId, state, visible }: { appSessionId: AppSessionId; tabId: string; state: SheetToolState; visible: boolean }) {
  const sheet = useSessionSheet(appSessionId, visible, useStore(state.sheet));
  // C9's E11: a running preview stops while the tab is out of view and while the window is hidden (minimized, another
  // Space), which the panel's `visible` does not see
  const inView = useShown() && visible;
  const waits = useAttention((s) => isAddress(appSessionId) && selectPendingOf(s, appSessionId).some((item) => questionOfItem(item.id) !== null)); // H8
  const [at, onAt] = useState(false); // H8: the keyboard is in the sheet
  // H8: in its place, though a page may cover it
  const inPlace = useLayout((s) => surfaceSession(s) === appSessionId && [...mainInView(s), ...sideInView(s)].some((tab) => tab.id === tabId)) || visible;
  const yields = useGivesWay(appSessionId, tabId, state, 'session' in sheet ? sheet.session : state.sheet.getState(), inPlace, at); // H8
  const focus = useStore(state.focus);
  // An ask is handed to the sheet while the tab shows, and the sheet puts the keyboard on its card once the card is
  // listed. It is used for the tab's lifetime when the tab goes out of view, whether the body goes with it (another tab
  // shown, the column hidden, the tab closed) or stays mounted unseen (a destination page over the column, a collapsed
  // panel), so the tab shown again moves nothing; a body the host draws again while the tab stays in view takes it
  // again, as does one that came before the card was listed.
  const pending = visible && focus !== null && !focus.used ? focus : null;
  const landed = useRef<number | null>(null);
  const listed = pending !== null && sheet.shown === 'sheet' && sheet.mount.model.open.some((question) => question.id === pending.id);
  useEffect(() => {
    if (listed) landed.current = pending.request;
  }, [listed, pending]);
  const spend = useCallback(() => {
    const request = landed.current;
    if (request !== null) state.focus.setState((now) => (now !== null && now.request === request ? { ...now, used: true } : now), true);
  }, [state.focus]);
  useEffect(() => {
    if (!visible) spend();
  }, [visible, spend]);
  useEffect(
    () => () => {
      if (!tabInView(appSessionId, tabId)) spend();
    },
    [appSessionId, tabId, spend],
  );
  // Another record shown is the person moving on: an ask that landed on this one is used (C9's branch review)
  const show = (session: string) => {
    spend();
    state.sheet.setState(session, true);
  };
  const noSheet = useNoSheet(appSessionId, sheet.shown);
  const others = <OtherSheets appSessionId={appSessionId} shown={'session' in sheet ? sheet.session : null} onShow={show} />;
  if (yields) return null;
  return (
    <KeptSheet sheet={sheet} keep={waits} inView={inView}>
      {(drawn) => (
        <>
          {(drawn !== null || sheet.shown !== 'reading') && others}
          <DrawnBeside appSessionId={appSessionId} inPlace={inPlace} sheet={drawn?.session ?? (sheet.shown === 'reading' ? sheet.session : null)} at={at} onAt={onAt}>
            {/* one sheet a record, as the page's: question ids restart in each record, so a card, its acts in flight and a
                running preview are the record's they were drawn on (C9's branch review) */}
            {drawn !== null && <SessionSheet pinNotes key={drawn.session} {...drawn.mount} focus={pending} inView={inView} />}
          </DrawnBeside>
          {drawn === null && <Standing state={noSheet} className="flex-1" />}
        </>
      )}
    </KeptSheet>
  );
}

/** H8: the side sheet's own drawing, which says what it draws and whether the person is at it: the keyboard in it, or an
 * answer begun. */
function DrawnBeside({ appSessionId, inPlace, sheet, at, onAt, children }: { appSessionId: AppSessionId; inPlace: boolean; sheet: string | null; at: boolean; onAt(at: boolean): void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const begun = useSheets((s) => sheet !== null && selectSheetMemory(s, sheet).drafts.size > 0);
  useDrawnBeside(appSessionId, inPlace, sheet, at || begun);
  const follow = () => onAt(root.current?.contains(document.activeElement) === true);
  useEffect(follow); // an element that goes takes the keyboard with it and says nothing
  return (
    <div
      ref={root}
      className="contents"
      onFocus={follow}
      // a window that loses the keyboard keeps its place
      onBlur={(event) => document.hasFocus() && !event.currentTarget.contains(event.relatedTarget) && onAt(false)}
    >
      {children}
    </div>
  );
}

/**
 * H8: a side sheet in its place whose record the session's page has (./owner.ts) draws nothing and closes, whatever brought it
 * into view. One that has just come takes the keyboard to the page, at the question it was opened for, so that no press is
 * dead; one that was there moves it only where it had it.
 */
function useGivesWay(appSessionId: AppSessionId, tabId: string, state: SheetToolState, key: string | null, inPlace: boolean, at: boolean): boolean {
  const yields = useSheetOwner(appSessionId, key) === 'page' && inPlace;
  const was = useRef({ there: false, at: false });
  useLayoutEffect(() => {
    if (!yields) return;
    const asked = state.focus.getState();
    if (!was.current.there || was.current.at) showInMain(appSessionId, asked?.used === false ? asked.id : null, state.sheet.getState());
    void panelHost.closeTab(tabId);
  }, [yields, appSessionId, tabId, state]);
  useEffect(() => {
    was.current = { there: inPlace && !yields, at };
  }, [inPlace, yields, at]);
  return yields;
}

function SheetToolBody({ state, ctx }: { state: SheetToolState; ctx: PanelToolContext }) {
  return (
    <div className={SCROLL} data-sheet-tool="">
      {ctx.appSessionId === null ? <Standing state={{ kind: 'nothing', title: STANDING.open }} /> : <SheetBody appSessionId={ctx.appSessionId} tabId={ctx.editorHost.tabId} state={state} visible={ctx.visible} />}
    </div>
  );
}

export const sheetTool: PanelTool<SheetToolState, SheetToolParams> = {
  id: SHEET_TOOL_ID,
  title: SHEET_WORDS.tab,
  icon: SheetIcon,
  pinnable: false,
  multiInstance: false,
  createState({ appSessionId, instanceId, params }: PanelToolInit<SheetToolParams>) {
    const focus = createStore<Focus>(() => null);
    const sheet = createStore<string | null>(() => params?.session ?? null);
    ask(focus, params?.at);
    return { appSessionId, focus, sheet, stop: followCount(appSessionId, instanceId, sheet) };
  },
  open(state, params) {
    state.sheet.setState(params?.session ?? null, true); // set before the ask, so the question is looked for on its own sheet
    ask(state.focus, params?.at);
  },
  beforeClose: async () => true, // the drafts are the window's store's, kept per session: closing loses nothing
  dispose: (state) => state.stop(),
  render: SheetToolBody,
};

// Z16: whether the machine of another machine's session lists the sheet's capability in its roster entry now.
const servesSheet = (appSessionId: AppSessionId): boolean => useMachines.getState().machines.get(machineOf(appSessionId))?.capabilities?.includes(SHEET_CAPABILITY) ?? false;

/**
 * The session's sheet in the side column, at `questionId` when one is named: the app's `openSheet`. Another machine's
 * session has its sheet where that machine's endpoint serves it (its roster entry lists `rl2.sheet`, Z16); elsewhere its
 * open shows nothing more than the session it already shows. One the main area draws is shown there (H8, ./in-main.ts). `session`: the engine session of the record the question
 * is on, where the opener's item names one (board 940: a continued session's two records).
 */
export function openSheet(appSessionId: AppSessionId, questionId: string | null, session?: string): void {
  if (!usePanelHost.getState().tools.has(SHEET_TOOL_ID)) return;
  const remote = isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
  if (remote && showInMain(appSessionId, questionId, session === undefined ? null : addressOf(machineOf(appSessionId), session))) return; // H8: its chat's place draws it
  if (remote && !servesSheet(appSessionId) && !drawsStored(appSessionId)) return; // H8: a sheet the store draws needs no link
  const key = session === undefined ? undefined : remote ? addressOf(machineOf(appSessionId), session) : session;
  panelHost.addTool<SheetToolParams>(SHEET_TOOL_ID, { appSessionId, params: { ...(questionId !== null && { at: questionId }), ...(key !== undefined && { session: key }) }, activate: true });
}
