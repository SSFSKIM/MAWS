// E1 (M4): the Question sheet's state, one vanilla zustand store per session (E1 execution document, M4's decisions;
// `ReviewTool`'s per-session store, the budget store's read-at-every-ready). The asks are the host's (G6, X13: pending
// asks are host memory): read from `maws.asks.list` when a sheet mounts for a session not yet read (a refused read is
// shown and read again at the next mount or Retry) and again whenever the engine host is back at `ready` (a restarted
// host lost its table), and followed through the live `maws.ask.*` events, an event about an ask winning over a
// snapshot still on its way. A cancelled ask stays, marked with why, so the sheet can say the session ended or the
// turn was interrupted. Drafts live here, not in components, so switching tabs or sessions keeps half-filled answers.
//
// What the sheet shows (`shownAsk`): the selected ask when the store holds it; else the ask a capsule handed over
// (`historical`, residue 14), read-only from its own data, which works after a reload and for a disk-only session;
// else the first pending ask; else a cancelled one, until dismissed; else the resting state.
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { AskCancelReason, PendingAsk } from '@shared/maws/ask';
import type { AskRowData } from '../../../transcript';
import { SHEET } from './copy';
import type { AskQuestion } from '@shared/maws/tools';
import { canSubmit, complete, EMPTY_DRAFT, pickOption, setDesignSystem, toAnswer, toAnswers, type Draft, type ProjectRef } from './draft';

export interface SheetAsk extends PendingAsk {
  state: 'pending' | 'cancelled';
  cancelReason: AskCancelReason | null; // a cancelled ask's `maws.ask.cancelled.reason`; null while pending
}

export interface AskSheetState {
  asks: Map<string, SheetAsk>; // in the order they opened
  drafts: Map<string, Map<string, Draft>>; // askId → question id → draft
  selected: string | null;
  historical: AskRowData | null; // the read-only ask a capsule handed over
  loaded: boolean; // a `maws.asks.list` answer has been applied
  reading: boolean; // a `maws.asks.list` read is out
  readError: string | null; // the last read's refusal, until a read succeeds
  submitting: string | null; // the ask whose answers are on their way; one at a time across the session's asks
  failed: { askId: string; detail: string | null; dismiss: boolean } | null; // the last Submit's (or Dismiss's) refusal, offered for a retry of the same
  notice: string | null;
}

export type ShownAsk = { kind: 'live'; ask: SheetAsk } | { kind: 'historical'; ask: AskRowData } | { kind: 'rest' };

const initial = (): AskSheetState => ({ asks: new Map(), drafts: new Map(), selected: null, historical: null, loaded: false, reading: false, readError: null, submitting: null, failed: null, notice: null });

const stores = new Map<AppSessionId, StoreApi<AskSheetState>>();
// A read in flight per session, and the asks an event spoke for since it left, with the last thing the event said: the
// snapshot never overrides it, and a cancellation of an ask the store did not hold yet takes the snapshot's questions.
interface Read {
  touched: Map<string, 'opened' | 'answered' | { cancelled: AskCancelReason }>;
}
const reads = new Map<AppSessionId, Read>();
const requested = new Set<AppSessionId>(); // sessions whose sheet asked for the host's table at least once

export function askSheet(appSessionId: AppSessionId): StoreApi<AskSheetState> {
  let store = stores.get(appSessionId);
  if (!store) {
    store = createStore<AskSheetState>()(initial);
    stores.set(appSessionId, store);
  }
  return store;
}

// Tests.
export function resetAskSheets(): void {
  stores.clear();
  reads.clear();
  requested.clear();
}

export function shownAsk(state: AskSheetState): ShownAsk {
  const selected = state.selected === null ? undefined : state.asks.get(state.selected);
  if (selected) return { kind: 'live', ask: selected };
  if (state.historical !== null && state.historical.askId === state.selected) return { kind: 'historical', ask: state.historical };
  const held = [...state.asks.values()];
  const next = held.find((ask) => ask.state === 'pending') ?? held[0];
  return next ? { kind: 'live', ask: next } : { kind: 'rest' };
}

// An ask leaves the sheet: its drafts go, and so does the selection naming it (with the capsule's copy of it, which
// would otherwise show a stale pending ask read-only).
function without(state: AskSheetState, askId: string): Partial<AskSheetState> {
  const asks = new Map(state.asks);
  asks.delete(askId);
  const drafts = new Map(state.drafts);
  drafts.delete(askId);
  const leaving = state.selected === askId;
  return { asks, drafts, ...(leaving && { selected: null, historical: null }), ...(state.failed?.askId === askId && { failed: null }) };
}

// ---- the host's table --------------------------------------------------------------------------------------------------

export async function loadAsks(appSessionId: AppSessionId, client: MawsBridge): Promise<void> {
  const read: Read = { touched: new Map() };
  reads.set(appSessionId, read);
  const store = askSheet(appSessionId);
  store.setState({ reading: true });
  const result = await client.invoke('maws.asks.list', { appSessionId });
  if (reads.get(appSessionId) !== read) return; // a newer read superseded this one
  reads.delete(appSessionId);
  if (!result.ok) {
    store.setState({ reading: false, readError: result.error.message });
    return;
  }
  const state = store.getState();
  const listed = new Map(result.value.asks.map((ask) => [ask.askId, ask]));
  const asks = new Map<string, SheetAsk>();
  // what the store held: kept when the host still lists it, when an event spoke for it since the read left, or as a
  // cancelled ask's notice
  for (const [askId, ask] of state.asks) {
    if (listed.has(askId) || read.touched.has(askId) || ask.state === 'cancelled') asks.set(askId, ask);
  }
  // what the host listed and the store lacks: pending unless an event spoke for it meanwhile; an answer keeps it out,
  // a cancellation brings it in cancelled (its questions known only from here)
  for (const [askId, ask] of listed) {
    if (asks.has(askId)) continue;
    const said = read.touched.get(askId);
    if (said === undefined) asks.set(askId, { ...ask, state: 'pending', cancelReason: null });
    else if (typeof said === 'object') asks.set(askId, { ...ask, state: 'cancelled', cancelReason: said.cancelled });
  }
  const drafts = new Map([...state.drafts].filter(([askId]) => asks.has(askId)));
  store.setState({ asks, drafts, loaded: true, reading: false, readError: null });
}

// A sheet's mount: reads the host's table unless it was read or a read is out (a refused read is read again), and
// registers the session for the re-read at every host `ready`.
export function ensureLoaded(appSessionId: AppSessionId, client: MawsBridge): void {
  requested.add(appSessionId);
  if (askSheet(appSessionId).getState().loaded || reads.has(appSessionId)) return;
  void loadAsks(appSessionId, client);
}

// A machine's engine host is back at `ready`: every session of that machine read before is read again (P5 O6: each
// machine's asks are its own host's table).
export function reloadAsks(client: MawsBridge, machine: MachineRef): void {
  for (const appSessionId of requested) if (machineOf(appSessionId) === machine) void loadAsks(appSessionId, client);
}

/** RW5: what a session's asks did can't be told: read again if it was read. */
export function reloadAsksOf(appSessionId: AppSessionId, client: MawsBridge): void {
  if (requested.has(appSessionId)) void loadAsks(appSessionId, client);
}

// ---- live events ---------------------------------------------------------------------------------------------------------

type AskEvent = Extract<SessionEvent, { kind: 'maws.ask.opened' | 'maws.ask.answered' | 'maws.ask.cancelled' }>;
const isAskEvent = (event: SessionEvent): event is AskEvent => event.kind === 'maws.ask.opened' || event.kind === 'maws.ask.answered' || event.kind === 'maws.ask.cancelled';

// Said to the read still out, whose snapshot may be older than the event.
const touch = (appSessionId: AppSessionId, event: AskEvent) =>
  void reads.get(appSessionId)?.touched.set(event.askId, event.kind === 'maws.ask.opened' ? 'opened' : event.kind === 'maws.ask.answered' ? 'answered' : { cancelled: event.reason });

// Applies a batch's `maws.ask.*` events.
export function applyAskEvents(appSessionId: AppSessionId, events: readonly SessionEvent[]): void {
  const relevant = events.filter(isAskEvent);
  if (relevant.length === 0) return;
  const store = askSheet(appSessionId);
  for (const event of relevant) {
    touch(appSessionId, event);
    const state = store.getState();
    switch (event.kind) {
      case 'maws.ask.opened': {
        const { askId, toolUseId, requestId, blocking, title, context, questions, at } = event;
        const asks = new Map(state.asks).set(askId, { askId, toolUseId, requestId, blocking, title, context, questions, openedAt: at, state: 'pending', cancelReason: null });
        store.setState({ asks });
        break;
      }
      case 'maws.ask.answered':
        if (state.asks.has(event.askId)) store.setState(without(state, event.askId));
        break;
      case 'maws.ask.cancelled': {
        const ask = state.asks.get(event.askId);
        if (!ask) break;
        const drafts = new Map(state.drafts);
        drafts.delete(event.askId);
        store.setState({ asks: new Map(state.asks).set(event.askId, { ...ask, state: 'cancelled', cancelReason: event.reason }), drafts });
        break;
      }
    }
  }
}

// RW5: a launch told whole says how each ask stands at its end, not what happened now: one that waits and is not known here
// opens, one held here as waiting that is over ends, and any other (dismissed or answered before, a cancelled one's notice,
// what the person reads) stays as it is. A read of the host's table still out hears of them all.
export function applyAsksOf(appSessionId: AppSessionId, launch: readonly SessionEvent[]): void {
  const last = new Map<string, AskEvent>();
  for (const event of launch) if (isAskEvent(event)) last.set(event.askId, event);
  for (const event of last.values()) touch(appSessionId, event);
  const { asks } = askSheet(appSessionId).getState();
  applyAskEvents(appSessionId, [...last].filter(([askId, event]) => (event.kind === 'maws.ask.opened' ? !asks.has(askId) : asks.get(askId)?.state === 'pending')).map(([, event]) => event));
}

// ---- the person's moves --------------------------------------------------------------------------------------------------

// Shows an ask: one the store holds, else `historical` (the capsule's copy) read-only.
export function selectAsk(appSessionId: AppSessionId, askId: string | null, historical: AskRowData | null = null): void {
  askSheet(appSessionId).setState({ selected: askId, historical, notice: null });
}

export function editDraft(appSessionId: AppSessionId, askId: string, questionId: string, edit: (draft: Draft) => Draft): void {
  const store = askSheet(appSessionId);
  const { drafts } = store.getState();
  const forAsk = new Map(drafts.get(askId));
  forAsk.set(questionId, edit(forAsk.get(questionId) ?? EMPTY_DRAFT));
  store.setState({ drafts: new Map(drafts).set(askId, forAsk) });
}

// A cancelled ask, read: it leaves the sheet.
export function dismissAsk(appSessionId: AppSessionId, askId: string): void {
  const store = askSheet(appSessionId);
  if (store.getState().asks.get(askId)?.state === 'cancelled') store.setState(without(store.getState(), askId));
}

// Retry: the refused operation again, a Dismiss as a Dismiss (every question skipped, the drafts ignored), a Submit as a
// Submit (held back, as Submit is, while a question is half answered).
export function retryAsk(appSessionId: AppSessionId, askId: string, client: MawsBridge, projects: readonly ProjectRef[]): Promise<void> {
  const failed = askSheet(appSessionId).getState().failed;
  return submitAsk(appSessionId, askId, client, projects, { dismiss: failed?.askId === askId && failed.dismiss });
}

// Whether Retry can send now: a Dismiss always can (its rule ignores the drafts), a Submit while Submit could.
export const canRetry = (failed: AskSheetState['failed'], questions: readonly AskQuestion[], drafts: ReadonlyMap<string, Draft> | undefined): boolean =>
  failed?.dismiss === true || canSubmit(questions, drafts);

// UX wave U1a §E: a double-click on a single-choice option picks it, and submits the ask when the form is then complete
// and `sendable` (Submit not held back for the session's machine).
export function chooseOption(appSessionId: AppSessionId, askId: string, question: AskQuestion, label: string, client: MawsBridge, projects: readonly ProjectRef[], sendable: boolean): void {
  const store = askSheet(appSessionId);
  if (store.getState().submitting !== null) return;
  editDraft(appSessionId, askId, question.id ?? '', (draft) => pickOption(question, draft, label));
  const now = store.getState();
  const ask = now.asks.get(askId);
  if (sendable && ask !== undefined && complete(ask.questions, now.drafts.get(askId))) void submitAsk(appSessionId, askId, client, projects);
}

export const dismissNotice = (appSessionId: AppSessionId): void => askSheet(appSessionId).setState({ notice: null });

// Submit: every question's answer (the empty ones skipped) through `maws.ask.answer`. Delivered: the ask leaves and the
// next pending one shows. Not pending: answered elsewhere, so it leaves with a notice. Refused (`write_failed`, or the
// command itself): the drafts stay and the sheet offers a retry. F's L176: a design system picked is read first
// (`artifacts.get`, no preparation); one deleted since the pick is not sent by its id, which the host's chain would skip
// silently: its pick is cleared, the notice names it and nothing is sent, so the owner picks again. A check that cannot
// be read is refused like the command itself.
//
// UX wave U1a §E: `dismiss` sends the same one answer with every question skipped, whatever the drafts hold (a half-typed
// Other included); it is the form's Dismiss, held back only while another answer is out. A refusal keeps which it was,
// so Retry sends the same again (`retryAsk`).
export async function submitAsk(appSessionId: AppSessionId, askId: string, client: MawsBridge, projects: readonly ProjectRef[], { dismiss = false }: { dismiss?: boolean } = {}): Promise<void> {
  const store = askSheet(appSessionId);
  const state = store.getState();
  const ask = state.asks.get(askId);
  // Submit's own rule, for Retry too: nothing while another answer is out, nothing while a question is half answered
  if (!ask || ask.state !== 'pending' || state.submitting !== null || (!dismiss && !canSubmit(ask.questions, state.drafts.get(askId)))) return;
  store.setState({ submitting: askId, failed: null, notice: null });
  const answers = dismiss ? ask.questions.map((question) => toAnswer(question, EMPTY_DRAFT)) : toAnswers(ask.questions, state.drafts.get(askId), projects);
  const gone: { questionId: string; name: string }[] = [];
  for (const answer of answers) {
    if (answer.designSystemId === undefined) continue;
    const found = await client.invoke('artifacts.get', { artifactId: answer.designSystemId, prepare: false });
    if (!found.ok) {
      store.setState({ submitting: null, failed: { askId, detail: found.error.message, dismiss } });
      return;
    }
    if (found.value.artifact?.kind !== 'design_system') gone.push({ questionId: answer.id, name: answer.name ?? answer.designSystemId });
  }
  if (gone.length > 0) {
    const drafts = store.getState().drafts;
    const forAsk = new Map(drafts.get(askId));
    for (const { questionId } of gone) forAsk.set(questionId, setDesignSystem(forAsk.get(questionId) ?? EMPTY_DRAFT, null));
    store.setState({ submitting: null, drafts: new Map(drafts).set(askId, forAsk), notice: SHEET.systemDeleted(gone.map((system) => system.name)) });
    return;
  }
  const result = await client.invoke('maws.ask.answer', { appSessionId, askId, answers });
  const now = store.getState();
  if (!result.ok) {
    store.setState({ submitting: null, failed: { askId, detail: result.error.message, dismiss } });
    return;
  }
  switch (result.value.outcome) {
    case 'delivered':
      store.setState({ submitting: null, ...(now.asks.has(askId) ? without(now, askId) : {}) });
      return;
    case 'not_pending':
      store.setState({ submitting: null, ...(now.asks.has(askId) ? without(now, askId) : {}), notice: SHEET.answeredElsewhere });
      return;
    case 'write_failed':
      store.setState({ submitting: null, failed: { askId, detail: null, dismiss } });
  }
}
