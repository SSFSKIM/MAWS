// Attention items per session (C5 execution document, Renderer stores; residue *Stores and events*). Fed by
// `ipc/events.ts`. `attention.list` and `attention.changed` carry no revision by agreement, so while the snapshot is
// outstanding every change is buffered per session (last one wins, an empty list included) and replayed over the
// snapshot when it lands; after that a change replaces its session's list directly. P5 O6 M4: all of this per machine,
// each machine's snapshot and buffer its own (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, M4).
// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "The feed"): another machine's attention feed,
// as main says it in `remote.attention`, replaces that machine's partition whole, and says whether main holds it greyed
// (from its link's `down` until the next snapshot, through an `up` before it): a greyed partition's items are drawn and
// never counted (`selectGreyedNeedsYou` beside `selectNeedsYou`). Greying is main's word alone, never read from the roster.
// The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): greying is an item's. On a
// greyed session an item main names `answerable` is not greyed: it can be answered through the hub, so it is drawn and
// counted as any other (`isGreyed`), beside one that only its Mac could take.
import { create } from 'zustand';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, AttentionId, EventId, ToolUseId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { ipcError } from '@shared/ipc/errors';
import type { CommandResult, EventPayload, MawsBridge } from '@shared/ipc/schema';
import type { LaneAAsked } from '@shared/ipc/schema/lane-a';
import { bareOf, isAddress } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending'; // RW1
import { waitingByCall, waits } from '@shared/attention/kinds';
import { waitingForms, waitingRequests } from '@shared/attention/waiting'; // UX wave U1b
import { needsYou, type NeedsYouRow } from '../attention/derive';
import type { QuestionDraft } from '../request-card/question-steps';
import type { FormValues } from '../request-card/variants/elicitation-form';
import { isLaneAItem } from '@shared/attention/lane-a-item';
import type { ListedSession } from './sessions';

export interface AttentionState {
  loaded: boolean;
  bySession: Map<AppSessionId, AttentionItem[]>;
  version: number; // bumped on every write to bySession; selectors memoise on it
  notificationDelivery: 'os' | 'fallback' | null;
  // Non-null only while some machine's attention.list is outstanding: every such machine's buffered changes (P5 O6 M4).
  pendingReplacements: Map<AppSessionId, AttentionItem[]> | null;
  // The originating `*.requested` event of an item (`attention.request`), fetched once per item for the previews; null
  // for an item with no broker request, and for one whose read failed twice (then also in `unreadable`), so the docked
  // swap shows it as a notice instead of waiting for a read that will not come.
  requests: Map<AttentionId, SessionEvent | null>;
  unreadable: Map<AttentionId, string>; // why an item's request could not be read; forgotten once the item no longer waits
  // A question's draft and the answer actually submitted, shared by chat and Inbox. Unlike the list's delivery,
  // this belongs to the incarnation: it still speaks for the card when the item has left or another took its id.
  questions: ReadonlyMap<string, QuestionRecord>;
  elicitationDrafts: Map<AttentionId, FormValues>;
  // UX wave U1b (the branch review's ruling of 2026-11-15 UTC): beside them, by the same lifetime, the text a card's box
  // holds: a prompt's reason for denying, a plan's feedback. Present: the box is open with that text; absent: closed.
  textDrafts: Map<AttentionId, string>;
  // P5 O7 M6: the sessions of every machine whose attention main holds greyed.
  greyed: ReadonlySet<AppSessionId>;
  // H8: the machines main holds so, whether or not anything of theirs waits: its word that they are offline.
  offline: ReadonlySet<MachineRef>;
  // RW8: the machines whose attention is their own word now, as main says it (`reported`) or by an answered `attention.list`.
  reported: ReadonlySet<MachineRef>;
  // H8: of the greyed sessions' items, those that can be answered all the same; and the question records whose sheet the
  // store draws now, by `storedKey`.
  answerable: ReadonlySet<AttentionId>;
  stored: ReadonlyMap<string, StoredRecord>;
  // UX wave U1b (Interfaces §G, decisions 8 and 21): what is known of a question's answer before the transcript's own row
  // carries it, by the addressed session and the call: the answers this window sent, a dismissal, or a settlement's
  // words. Memory, per window. The ruling of 2026-11-15 on M1's D-2: a receipt lasts until the row carries its own
  // answers (the row then reads its own) or the session leaves this window (`forgetReceipts`, called by the card's
  // follower, `request-card/receipts.ts`); a session's list emptied or dropped by a snapshot is no leaving.
  receipts: ReadonlyMap<AppSessionId, ReadonlyMap<ToolUseId, Receipt>>;
  recordReceipt(appSessionId: AppSessionId, call: ToolUseId, receipt: Receipt): void; // a `settled` receipt never replaces an `answers` or a `dismissed` one
  forgetReceipts(appSessionId: AppSessionId): void; // the session left: its receipts go, and only its own
  // UX wave U1b (Interfaces §G "The delivery", decision 17): a card's answer, held by the request so that a card mounted
  // again, or another placement of the same item, reads the one state. One answer in flight per item; `sent` until the
  // item leaves the session's list; `not_pending` for NOT_PENDING_MS, then `closed` (drawn by no placement) until the
  // item leaves; `failed` with the answer a Retry sends again. An entry goes when its item leaves the list.
  // RW1: `unconfirmed`, main could not tell whether an answer it sent was applied: no Retry and no second answer for that
  // incarnation of the request, whose card says so until the item leaves or is replaced, or a late outcome settles it:
  // applied, `sent`; proven never applied, `failed`, its controls and Retry back. A `failed` with no answer to send again:
  // the request was sent again under a new event, which is read afresh for the person to answer (`REQUEST_CHANGED`).
  deliveries: ReadonlyMap<AttentionId, Delivery>;
  deliver(item: AttentionItem, answer: RequestAnswer, presented?: EventId | null, delivered?: () => void): Promise<Outcome>; // delivered: on success, even past the unconfirmed bound
  // UX wave U1b M3 (the architect's ruling of 2026-11-15): the test reset's (`fillStores`), which no `setState` reaches:
  // the answers held in flight, so a case that left one out keeps no later case's answer from being sent. The app never
  // calls it.
  forgetAnswersInFlight(): void;
  // UX wave U1b (Interfaces §G "The settling receipt", decision 20): a terminal session's request answered first elsewhere
  // says so for SETTLED_MS where it stood, held here (the end row leaves with its last request). Written and removed by
  // the card's follower (`request-card/receipts.ts`); never a waiting request: no list, count or key reads it.
  settling: ReadonlyMap<AppSessionId, readonly Settling[]>;
  holdSettling(appSessionId: AppSessionId, entry: Settling): void;
  releaseSettling(appSessionId: AppSessionId, id: AttentionId): void;
  // P5 O6 M4: per machine. A machine's snapshot replaces its sessions' lists only, and buffers only its changes; begun
  // again (a new generation of its link) it drops what it had buffered.
  beginSnapshot(machine: MachineRef): void;
  applySnapshot(items: AttentionItem[], machine: MachineRef): void;
  // The snapshot nobody answered: the machine's buffer replays over what is held, and nothing is removed.
  cancelSnapshot(machine: MachineRef): void;
  applyChanged(change: EventPayload<'attention.changed'>, machine: MachineRef): void;
  // UX wave U1a (Reported 9): a session's list that the machine's feed and lists never carry (lane A's mirror of a remote
  // terminal session, `lane-a/remote-connect.ts`), written at once, never buffered, and left standing, its drafts with it,
  // by the machine's snapshots until the mirror ends (`items` null). RW10 G1: the feed carries a terminal session's requests
  // too. Neither's silence takes one the other lists, since either can be behind or cut alone; the mirror's word that one
  // was settled or taken (`over`) does.
  applyMirrored(change: { appSessionId: AppSessionId; items: AttentionItem[] | null; over?: readonly AttentionId[] }, machine: MachineRef): void;
  // P5 O7 M6: another machine's feed snapshot (`remote.attention`), its partition replaced whole and greyed or not.
  applyRemote(snapshot: EventPayload<'remote.attention'>): void;
  /** RW4: access to these sessions was taken away: what waits there goes; what the person wrote for it stays. */
  forgetSessions(of: (appSessionId: AppSessionId) => boolean): void;
  applyNotified(notified: EventPayload<'attention.notified'>): void;
  loadRequest(client: MawsBridge, item: AttentionItem): Promise<void>; // once per item; a failed read is retried once
  retryRequest(client: MawsBridge, item: AttentionItem): Promise<void>; // an unreadable item's read, asked again (the card's Retry)
  setDraft(item: AttentionItem, draft: QuestionDraft): void;
  setElicitationDraft(id: AttentionId, values: FormValues): void;
  setTextDraft(id: AttentionId, text: string | null): void; // null: the box closed, its text gone
}

/** H8: a question record of another machine whose sheet the store draws: its storage session, the row it stands on, the
 * questions the copy lists that a later word settled, and those that wait which the copy has not. */
export type StoredRecord = { machine: MachineRef; session: string; row: AppSessionId; settled: readonly string[]; beside: readonly string[] };
export const storedKey = (machine: MachineRef, session: string): string => `${machine}\n${session}`;
const NONE_ANSWERABLE: ReadonlySet<AttentionId> = new Set();
/** H8: whether an item is greyed: its session's machine is offline, and it cannot be answered through the hub. */
export const isGreyed = (state: { greyed: ReadonlySet<AppSessionId>; answerable?: ReadonlySet<AttentionId> }, item: Pick<AttentionItem, 'id' | 'appSessionId'>): boolean =>
  state.greyed.has(item.appSessionId) && state.answerable?.has(item.id) !== true;

/** UX wave U1b (Interfaces §G): what is known of a question's answer before the transcript's own row carries it. */
export type Receipt = { answers: Record<string, string> } | { dismissed: true } | { settled: string };

/** UX wave U1b (Interfaces §G "The delivery"): where a card's answer stands, by its item. `closed`: answered elsewhere and
 * said so for NOT_PENDING_MS; no placement draws the card again until its item leaves the list. */
// RW1: a failure keeps, beside its answer, the event the answer was given on (`presented`), so a Retry sends the two as they
// were: an item's id names its request alone, and a replacement under the same request id must never take the old answer.
// RW6: `unsure`, nobody could say whether it arrived; its Retry stands, a request being answered once whoever asks.
// `recovered`: an answer this page does not hold, so there is none to retry; the person answers again.
export type Delivery =
  | { phase: 'answering' | 'sent' | 'closed' }
  | { phase: 'not_pending'; words?: string }
  | { phase: 'failed'; detail: string | null; answer: RequestAnswer | null; presented?: EventId | null; delivered?: () => void; unsure?: true; recovered?: true }
  | { phase: 'unconfirmed'; detail: string };
export type Outcome = 'delivered' | 'not_pending' | 'write_failed' | 'unconfirmed';
/** RW1: main's refusal for a bound remote answer whose result it could not resolve: it may or may not have been applied. */
export const ANSWER_UNCONFIRMED = 'answer-unconfirmed';
/** RW1: main's refusal of an answer whose request the machine has sent again under another event than the one answered. */
export const REQUEST_CHANGED = 'request-changed';
/** RW1: how long an answer to another machine is waited on before its card says it is unconfirmed: past main's own bound
 * on sending it, so an answer never sent says so first. Main answers at the outcome, however late. */
export const ANSWER_CONFIRM_MS = REMOTE_ACT_PENDING_MS + 5_000;
const refusalOf = (result: CommandResult<'session.answer'>): string | null => {
  const refusal = result.ok ? undefined : (result.error.issues as { refusal?: unknown } | undefined)?.refusal;
  return typeof refusal === 'string' ? refusal : null;
};
export const NOT_PENDING_MS = 2_000;
/** What a card says while its answer was too late (`not_pending`), and, after (decision 8a), its question's receipt: the
 * race's own words for the same fact (`lane-a/race.ts`; the word cut, N107). */
export const ANSWERED_ELSEWHERE = 'Answered elsewhere';

/** UX wave U1b (Interfaces §G "The settling receipt"): one request its terminal, or another client, answered first. */
export interface Settling { id: AttentionId; call: ToolUseId | null; agentId: AgentId | null; summary: string; words: string; until: number }

/** The way an answer reaches its session, given by the card's module (`request-card/RequestCard.tsx`): the session's
 * controls port and lane A's race. Both import MAWS's IPC client, which this store must not: a row's view imports the
 * store, and desk web bundles the rows. */
export interface AnswerPort {
  send(item: AttentionItem, answer: RequestAnswer, presented?: EventId | null): Promise<CommandResult<'session.answer'>>; // RW1: `presented`, the event answered
  latePermission?(item: AttentionItem, answer: Extract<RequestAnswer, { kind: 'permission' }>, listed: boolean, presented?: EventId | null): string;
  terminalOnly(item: AttentionItem): boolean; // a request the terminal alone answers now: answered elsewhere puts it back to pending
  reload(item: AttentionItem): void; // RW1: reads the item's request again (`loadRequest` with the card's client)
  // RW1: what a card says of an answer unsettled past ANSWER_CONFIRM_MS, for a lane B session on another machine; null: no such bound
  unconfirmedWords(item: AttentionItem): string | null;
}
const NOT_CONNECTED: CommandResult<'session.answer'> = { ok: false, error: ipcError('internal', 'No answer path is connected') };
const NO_PORT: AnswerPort = { send: () => Promise.resolve(NOT_CONNECTED), terminalOnly: () => false, reload: () => {}, unconfirmedWords: () => null };
let answerPort: AnswerPort = NO_PORT;
/** Gives the store its answer path; the returned function takes it back. */
export function connectAnswers(port: AnswerPort): () => void {
  answerPort = port;
  return () => {
    if (answerPort === port) answerPort = NO_PORT;
  };
}

// A question's call, for the receipts a delivery writes: the engine's or a bridge's question (kind `question`, or
// `async_input` for a terminal's asynchronous question) with a call id; null for any other request.
const questionCall = (item: AttentionItem): ToolUseId | null => (item.kind === 'question' || item.kind === 'async_input' ? item.request.toolUseId : null);
// Decision 8b: a plan's row keeps the known answer too, so the answered-elsewhere receipt is written for a plan's call as
// well as a question's.
const answeredCall = (item: AttentionItem): ToolUseId | null => (item.kind === 'plan' ? item.request.toolUseId : questionCall(item));

// What a delivered answer says of its question (M1's D-5, moved here with the delivery): the answers sent, or a dismissal
// for the decline; nothing for an answer to any other request. A question's item, the engine's or a bridge's, is of kind
// `question`, or `async_input` for a terminal's asynchronous question.
function receiptOfAnswer(item: AttentionItem, answer: RequestAnswer): Receipt | null {
  if (questionCall(item) === null) return null;
  if (answer.kind === 'question') return { answers: { ...answer.answers } };
  return answer.kind === 'permission' && answer.decision !== 'allow' ? { dismissed: true } : null;
}

const isTerminals = (item: AttentionItem): boolean => isLaneAItem(isAddress(item.id) ? bareOf(item.id) : item.id);
// RW10 G1: with the view of a terminal session's request read on its own, what an answer to it is held against
const askedBy = new WeakMap<SessionEvent, LaneAAsked>();
export const askedOfView = (view: SessionEvent | null | undefined): LaneAAsked | null => (view == null ? null : (askedBy.get(view) ?? null));

export const REQUEST_RETRY_MS = 1_000; // the wait before a failed `attention.request` read is retried, once

// RW1: an item's id names its request alone (`${app}:${requestId}`), which a replacement (a later launch asking again)
// reuses; the moment it was raised tells one incarnation from the next, and stays the same however often a list says it.
// Desk web also uses the question stepper. Its bridge cards have only an id, already scoped to machine,
// session and request. Keep that key distinct from a MAWS request even if their ids are identical.
export const incarnationOf = (item: AttentionItem | Pick<AttentionItem, 'id'>): string =>
  'request' in item ? JSON.stringify([item.id, item.createdAt, item.request.toolUseId]) : JSON.stringify([item.id]);

// An answer can be uncertain even with a definite refusal on the next try. Keep the previous possibility, not
// a chain of retries. "unsure" is retryable (lane A, or asked again); RW1's "unconfirmed" is not.
export interface QuestionAttempt {
  answer: RequestAnswer;
  status: Delivery | { phase: 'unsure' };
  earlier?: RequestAnswer;
}
export interface QuestionRecord {
  draft?: QuestionDraft;
  attempt?: QuestionAttempt;
}
export const selectQuestion = (state: Pick<AttentionState, 'questions'>, item: AttentionItem) => state.questions.get(incarnationOf(item));

/** A refusal concerns only that attempt. It cannot settle an earlier uncertain answer or dismissal. */
export function questionOutcome(record: QuestionRecord | undefined) {
  const attempt = record?.attempt;
  if (!attempt) return { phase: 'open' } as const;
  const { status, answer, earlier } = attempt;
  switch (status.phase) {
    case 'answering':
    case 'sent':
    case 'unsure':
    case 'unconfirmed':
      return { phase: status.phase, answer } as const;
    default:
      if (earlier) return { phase: 'unsure', answer: earlier } as const;
      return status.phase === 'failed' ? status : ({ phase: 'not_pending' } as const);
  }
}

const RECENT_QUESTIONS = 128; // beyond those still waiting or sending, for a card left in sight or a list that comes back
function bounded(questions: Map<string, QuestionRecord>, bySession: AttentionState['bySession']) {
  if (questions.size <= RECENT_QUESTIONS) return questions;
  const open = new Set<string>();
  for (const items of bySession.values()) for (const item of items) if (waits(item)) open.add(incarnationOf(item));
  let recent = 0;
  for (const [key, record] of [...questions].reverse()) {
    if (!open.has(key) && record.attempt?.status.phase !== 'answering' && ++recent > RECENT_QUESTIONS) questions.delete(key);
  }
  return questions;
}

function withQuestion(state: AttentionState, item: AttentionItem, change: QuestionRecord) {
  const key = incarnationOf(item);
  const questions = new Map(state.questions);
  questions.delete(key);
  questions.set(key, { ...state.questions.get(key), ...change });
  return bounded(questions, state.bySession);
}

// Every listed item's incarnation, read from the lists themselves (whoever wrote them), once per lists map.
const incarnationsCache = new WeakMap<ReadonlyMap<AppSessionId, AttentionItem[]>, ReadonlyMap<AttentionId, string>>();
function incarnationsOf(bySession: ReadonlyMap<AppSessionId, AttentionItem[]>): ReadonlyMap<AttentionId, string> {
  let found = incarnationsCache.get(bySession);
  if (!found) {
    const all = new Map<AttentionId, string>();
    for (const items of bySession.values()) for (const one of items) all.set(one.id, incarnationOf(one));
    incarnationsCache.set(bySession, (found = all));
  }
  return found;
}

// The unreadable items that no longer wait (answered or retired) are forgotten, with the null their read left cached.
function forgetSettled(state: Pick<AttentionState, 'requests' | 'unreadable'>, bySession: Map<AppSessionId, AttentionItem[]>): Partial<AttentionState> {
  if (state.unreadable.size === 0) return {};
  const pending = new Set([...bySession.values()].flatMap((items) => items.filter(waits).map((item) => item.id)));
  const settled = [...state.unreadable.keys()].filter((id) => !pending.has(id));
  if (settled.length === 0) return {};
  const requests = new Map(state.requests);
  const unreadable = new Map(state.unreadable);
  for (const id of settled) {
    requests.delete(id);
    unreadable.delete(id);
  }
  return { requests, unreadable };
}

// Text and elicitation drafts leave with the item. A question’s stays with its answer.
function forgetClosedDrafts(state: Pick<AttentionState, 'textDrafts' | 'elicitationDrafts'>, bySession: Map<AppSessionId, AttentionItem[]>, closed: ReadonlyMap<AttentionId, unknown>): Partial<AttentionState> {
  if (state.textDrafts.size === 0 && state.elicitationDrafts.size === 0) return {};
  const open = new Set<string>([...closed.keys(), ...[...bySession.values()].flatMap((items) => items.filter(waits).map((item) => item.id))]);
  const textDrafts = new Map([...state.textDrafts].filter(([id]) => open.has(id)));
  const elicitationDrafts = new Map([...state.elicitationDrafts].filter(([id]) => open.has(id)));
  return {
    ...(textDrafts.size !== state.textDrafts.size && { textDrafts }),
    ...(elicitationDrafts.size !== state.elicitationDrafts.size && { elicitationDrafts }),
  };
}

// UX wave U1b (§G "The delivery"): a list entry goes when the item no longer waits.
function forgetClosedDeliveries(deliveries: AttentionState['deliveries'], bySession: Map<AppSessionId, AttentionItem[]>): Partial<AttentionState> {
  if (deliveries.size === 0) return {};
  const open = new Set([...bySession.values()].flatMap((items) => items.filter(waits).map((item) => item.id)));
  const kept = new Map([...deliveries].filter(([id]) => open.has(id)));
  return kept.size === deliveries.size ? {} : { deliveries: kept };
}

const sameReceipt = (a: Receipt | undefined, b: Receipt): boolean => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

interface Raised { shown: string; feed?: string; mirror?: string; over?: boolean }

// P5 O6 M4: a machine's part of the store, the sessions whose lists the calls naming it wrote (never parsed from ids), and
// its changes buffered while its snapshot is outstanding.
interface Partition {
  sessions: Set<AppSessionId>;
  // U1a: those of its sessions whose list the mirror writes (`applyMirrored`), with the mirror's items, which no snapshot
  // replaces. The question sheet's C6.2 (Z11): such a session's list is the mirror's items followed by the feed's (`feed`),
  // since the feed now says a terminal session's sheet items under the same address; each writer replaces its own part.
  mirrored: Map<AppSessionId, { items: AttentionItem[]; over: ReadonlySet<AttentionId> }>;
  feed: Map<AppSessionId, AttentionItem[]>; // C6.2: what the feed, a snapshot or a change, last wrote for each session
  // RW10 G1: a terminal session's requests, by when each is shown to have been raised, and when either writer has it: where
  // its bridge names no time they differ, and what the person wrote is kept by it (`incarnationOf`). `over`: the mirror said it is
  raised: Map<AppSessionId, ReadonlyMap<AttentionId, Raised>>;

  buffer: Map<AppSessionId, AttentionItem[]> | null;
  greyed: boolean; // P5 O7 M6: as main last said it in `remote.attention`
  answerable: ReadonlySet<AttentionId>; // H8: likewise
  // P5 O7 M6 (M6c fix wave 1): main's feed speaks for this machine (a first `remote.attention` came), for the page's life:
  // a snapshot begun for it (an RL2 machine the roster brought up before the org rows named it) buffers nothing, and its
  // answer, late or failed, writes nothing, so it can neither bring back an item the feed cleared nor erase one it holds.
  fed: boolean;
}

export function createAttentionStore() {
  // RW1: each read in flight with the incarnation it was asked for and its own ticket; a read whose entry is gone or
  // another's (its incarnation left or was replaced) lands nowhere
  const inFlight = new Map<AttentionId, { incarnation: string; ticket: object; promise: Promise<void> }>();
  // RW1: the store's own reads (not a view another writer seeded, as lane A's mirror does) by the incarnation each is of
  const reads = new Map<AttentionId, { incarnation: string; value: SessionEvent | null }>();
  const answering = new Map<string, { ticket: object; promise: Promise<Outcome> }>(); // only an answer to the same incarnation can join a write
  // U1b (M2's review, on the ruling on M1's D-2): how many times each session left this window (`forgetReceipts`). A
  // delivery writes its receipt only when its session has not left since the answer went out: the leaving is said once,
  // at its edge, and an outcome arriving after it would otherwise write the session's receipts again.
  const departures = new Map<AppSessionId, number>();
  const departuresOf = (id: AppSessionId) => departures.get(id) ?? 0;
  const partitions = new Map<MachineRef, Partition>();
  // RW4: the requests of sessions closed to this person (`forgetSessions`): what the person wrote for one stays until its
  // session's list says again what waits, and is given to that incarnation alone
  const closed = new Map<AttentionId, { session: AppSessionId; incarnation: string }>();
  const partition = (machine: MachineRef): Partition => {
    let p = partitions.get(machine);
    if (!p) partitions.set(machine, (p = { sessions: new Set(), mirrored: new Map(), feed: new Map(), raised: new Map(), buffer: null, greyed: false, answerable: NONE_ANSWERABLE, fed: false }));
    return p;
  };
  // RW10 G1: a request keeps the moment it was first shown with, whichever of the two writers comes, goes or goes on alone,
  // until one of them says itself that it was raised anew
  const momentsOf = (p: Partition, id: AppSessionId): ReadonlyMap<AttentionId, Raised> => {
    const before = p.raised.get(id);
    const now = new Map<AttentionId, Raised>();
    if (before === undefined && !p.mirrored.has(id)) return now; // the feed's alone, as it dates them
    for (const [by, items] of [['feed', p.feed.get(id)], ['mirror', p.mirrored.get(id)?.items]] as const) {
      for (const item of items ?? []) {
        if (!isTerminals(item)) continue;
        const was = before?.get(item.id);
        const at = item.createdAt;
        const anew = (was?.[by] !== undefined && was[by] !== at) || (by === 'mirror' && was?.over === true);
        now.set(item.id, { ...now.get(item.id), shown: anew ? at : (now.get(item.id)?.shown ?? was?.shown ?? at), [by]: at, over: p.mirrored.get(id)?.over.has(item.id) === true });
      }
    }
    if (now.size > 0) p.raised.set(id, now);
    else p.raised.delete(id);
    return now;
  };
  // C6.2 (Z11): a session's list, `current` kept where it holds the same items: a mirrored session's is the mirror's items
  // followed by the feed's (RW10 G1: a request both list is one item, and not one the mirror says is over); any other's is
  // the feed's as written
  const listOf = (p: Partition, id: AppSessionId, current: AttentionItem[] | undefined): AttentionItem[] | undefined => {
    const moments = momentsOf(p, id);
    const dated = (items: AttentionItem[]) => {
      const off = (item: AttentionItem) => moments.has(item.id) && moments.get(item.id)!.shown !== item.createdAt;
      return items.some(off) ? items.map((item) => (off(item) ? { ...item, createdAt: moments.get(item.id)!.shown, stateChangedAt: moments.get(item.id)!.shown } : item)) : items;
    };
    const mine = p.mirrored.get(id);
    const listed = p.feed.get(id);
    const theirs = listed && dated(listed);
    if (mine === undefined) return theirs;
    const stands = dated(mine.items);
    const own = new Set(mine.items.map((item) => item.id));
    const rest = theirs?.filter((item) => !isTerminals(item) || (!own.has(item.id) && !mine.over.has(item.id))) ?? [];
    const next = rest.length === 0 ? stands : [...stands, ...rest];
    return current !== undefined && current.length === next.length && current.every((item, i) => item === next[i]) ? current : next;
  };
  // Every outstanding snapshot's buffer, as the state shows them.
  const buffered = (): Map<AppSessionId, AttentionItem[]> | null => {
    const outstanding = [...partitions.values()].filter((p) => p.buffer !== null);
    return outstanding.length === 0 ? null : new Map(outstanding.flatMap((p) => [...p.buffer!]));
  };
  return create<AttentionState>()((set, get) => {
    // RW1: `item` is of an incarnation the lists have replaced since (an item not listed is nobody's replacement)
    const replacedSince = (item: AttentionItem): boolean => {
      const listed = incarnationsOf(get().bySession).get(item.id);
      return listed !== undefined && listed !== incarnationOf(item);
    };
    // P5 O7 M6: the greyed sessions once the partition's sessions were `before`: theirs as the partition now says.
    const greyedAfter = (p: Partition, before: Iterable<AppSessionId>): ReadonlySet<AppSessionId> => {
      const greyed = new Set(get().greyed);
      for (const id of before) greyed.delete(id);
      if (p.greyed) for (const id of p.sessions) greyed.add(id);
      return greyed;
    };
    // The partition's sessions replaced by `items`, grouped per session, into `bySession`; a mirrored session keeps the
    // mirror's items, followed by what `items` holds of it (C6.2, Z11: only sheet items arrive from the feed for one).
    const replace = (p: Partition, bySession: Map<AppSessionId, AttentionItem[]>, items: AttentionItem[]) => {
      for (const id of p.sessions) if (!p.mirrored.has(id)) bySession.delete(id);
      p.sessions = new Set(p.mirrored.keys());
      p.feed = new Map();
      for (const item of items) p.feed.set(item.appSessionId, [...(p.feed.get(item.appSessionId) ?? []), item]);
      for (const id of p.mirrored.keys()) bySession.set(id, listOf(p, id, bySession.get(id))!);
      for (const id of p.feed.keys()) {
        if (p.mirrored.has(id)) continue;
        bySession.set(id, listOf(p, id, undefined)!);
        p.sessions.add(id);
      }
      for (const id of p.raised.keys()) if (!p.mirrored.has(id) && !p.feed.has(id)) p.raised.delete(id);
    };
    // C6.2 (Z11): one session's list as the feed wrote it, laid after a mirror's items where it has one
    const writeFeed = (p: Partition, bySession: Map<AppSessionId, AttentionItem[]>, id: AppSessionId, items: AttentionItem[]) => {
      p.feed.set(id, items);
      bySession.set(id, listOf(p, id, bySession.get(id))!);
      p.sessions.add(id);
    };
    // On each list write, drop closed entries and (RW1) reads and forms of a replaced incarnation.
    // A question keeps its own draft and outcome, not those of whichever item has its id now.
    const forgetting = (bySession: Map<AppSessionId, AttentionItem[]>): Partial<AttentionState> => {
      const now = incarnationsOf(bySession);
      const before = incarnationsOf(get().bySession);
      const gone = (id: AttentionId, incarnation: string) => (now.has(id) ? now.get(id) !== incarnation : before.has(id));
      const replaced = new Set([...now].filter(([id, incarnation]) => before.has(id) && before.get(id) !== incarnation).map(([id]) => id));
      for (const [id, read] of inFlight) if (gone(id, read.incarnation)) inFlight.delete(id);
      const state = get();
      const stale = [...reads].filter(([id, read]) => gone(id, read.incarnation));
      let { requests, unreadable } = state;
      if (stale.length > 0) {
        requests = new Map(requests);
        unreadable = new Map(unreadable);
        for (const [id, read] of stale) {
          reads.delete(id);
          if (requests.get(id) === read.value) requests.delete(id); // a view written over it since is not the store's
          unreadable.delete(id);
        }
      }
      for (const [id, { session, incarnation }] of closed) {
        if ((bySession.get(session)?.length ?? 0) === 0) continue;
        closed.delete(id);
        if (now.has(id) && now.get(id) !== incarnation) replaced.add(id);
      }
      const kept = <M extends ReadonlyMap<AttentionId, unknown>>(map: M): M => ([...replaced].some((id) => map.has(id)) ? (new Map([...map].filter(([id]) => !replaced.has(id))) as unknown as M) : map);
      const textDrafts = kept(state.textDrafts);
      const elicitationDrafts = kept(state.elicitationDrafts);
      let deliveries = kept(state.deliveries);
      // A returning question rejoins the same write, even across an empty list. If instead it was reported
      // taken *before* it came back, it is no longer certain the session took it. A chat receipt cannot undo that.
      let questions = state.questions;
      if (questions.size) {
        for (const [session, items] of bySession) {
          if (state.bySession.get(session) === items) continue;
          for (const item of items) {
            const record = selectQuestion(state, item);
            const attempt = record?.attempt;
            if (!attempt || !waits(item) || deliveries.has(item.id)) continue;
            const { status } = attempt;
            if (status.phase === 'answering' || status.phase === 'unconfirmed') {
              deliveries = new Map(deliveries).set(item.id, status);
            } else if (status.phase === 'sent') {
              questions = new Map(questions).set(incarnationOf(item), { ...record, attempt: { ...attempt, status: { phase: 'unsure' } } });
            }
          }
        }
        if (questions.size > RECENT_QUESTIONS) questions = bounded(new Map(questions), bySession);
      }
      const base = { requests, unreadable, questions, textDrafts, elicitationDrafts };
      const settled = forgetSettled(base, bySession);
      for (const id of reads.keys()) if (!(settled.requests ?? requests).has(id)) reads.delete(id);
      return { ...base, deliveries, ...settled, ...forgetClosedDrafts(base, bySession, closed), ...forgetClosedDeliveries(deliveries, bySession) };
    };
    const reporting = (machine: MachineRef, says: boolean): Partial<AttentionState> => {
      const { reported } = get();
      if (reported.has(machine) === says) return {};
      return { reported: new Set(says ? [...reported, machine] : [...reported].filter((ref) => ref !== machine)) };
    };
    // The machine's snapshot over its own sessions: `items` null keeps what it holds; its buffer replays over it.
    const settle = (machine: MachineRef, items: AttentionItem[] | null) => {
      const p = partition(machine);
      if (p.fed) return; // the feed's partition (fix wave 1): it buffered nothing, and its answer is older than the feed
      const before = [...p.sessions];
      const bySession = new Map(get().bySession);
      if (items !== null) replace(p, bySession, items);
      for (const [appSessionId, replacement] of p.buffer ?? []) writeFeed(p, bySession, appSessionId, replacement);
      p.buffer = null;
      set({ bySession, version: get().version + 1, loaded: true, pendingReplacements: buffered(), greyed: greyedAfter(p, before), ...reporting(machine, items !== null), ...forgetting(bySession) });
    };
    return {
      loaded: false,
      bySession: new Map(),
      version: 0,
      notificationDelivery: null,
      pendingReplacements: null,
      requests: new Map(),
      unreadable: new Map(),
      questions: new Map(),
      textDrafts: new Map(),
      elicitationDrafts: new Map(),
      greyed: new Set(),
      offline: new Set(),
      reported: new Set(),
      answerable: NONE_ANSWERABLE,
      stored: new Map(),
      receipts: new Map(),
      deliveries: new Map(),
      settling: new Map(),
      beginSnapshot(machine) {
        const p = partition(machine);
        if (p.fed) return; // fix wave 1: the feed's changes apply as they come
        p.buffer = new Map();
        set({ pendingReplacements: buffered() });
      },
      applySnapshot: (items, machine) => settle(machine, items),
      cancelSnapshot: (machine) => settle(machine, null),
      applyChanged({ appSessionId, items }, machine) {
        const p = partition(machine);
        if (p.buffer) {
          p.buffer.set(appSessionId, items);
          set({ pendingReplacements: buffered() });
          return;
        }
        const bySession = new Map(get().bySession);
        writeFeed(p, bySession, appSessionId, items);
        const greyed = p.greyed && !get().greyed.has(appSessionId) ? greyedAfter(p, []) : get().greyed;
        set({ bySession, greyed, version: get().version + 1, ...forgetting(bySession) });
      },
      applyMirrored({ appSessionId, items, over }, machine) {
        const p = partition(machine);
        if (items === null) p.mirrored.delete(appSessionId);
        else p.mirrored.set(appSessionId, { items, over: new Set(over) });
        p.sessions.add(appSessionId);
        // C6.2 (Z11): the feed's part stands, after the mirror's items or, the mirror emptied, alone
        const list = listOf(p, appSessionId, undefined) ?? [];
        const bySession = new Map(get().bySession).set(appSessionId, list);
        const greyed = p.greyed && !get().greyed.has(appSessionId) ? greyedAfter(p, []) : get().greyed;
        set({ bySession, greyed, version: get().version + 1, ...forgetting(bySession) });
      },
      // Main's word, newer than anything an `attention.list` of the machine still outstanding could say (an RL2 machine's
      // roster can come up before its rows say it is listed): from here the feed alone speaks for the partition (`fed`),
      // so that list's buffered changes are dropped and its answer will write nothing.
      applyRemote({ machine, items, greyed: grey, reported, answerable, stored }) {
        const p = partition(machine);
        const before = [...p.sessions];
        const bySession = new Map(get().bySession);
        replace(p, bySession, items);
        p.buffer = null;
        p.fed = true;
        p.greyed = grey;
        const none = p.answerable.size === 0 && answerable === undefined;
        p.answerable = answerable === undefined ? NONE_ANSWERABLE : new Set(answerable);
        const kept = [...get().stored].filter(([, record]) => record.machine !== machine);
        set({
          ...(none ? {} : { answerable: new Set([...partitions.values()].flatMap((q) => [...q.answerable])) }),
          ...(kept.length === get().stored.size && (stored ?? []).length === 0 ? {} : { stored: new Map([...kept, ...(stored ?? []).map((record) => [storedKey(machine, record.session), { ...record, machine }] as const)]) }),
          bySession,
          version: get().version + 1,
          pendingReplacements: buffered(), greyed: greyedAfter(p, before),
          ...reporting(machine, reported === true),
          ...(get().offline.has(machine) === grey ? {} : { offline: new Set([...get().offline].filter((ref) => ref !== machine).concat(grey ? [machine] : [])) }),
          ...forgetting(bySession),
        });
      },
      forgetSessions(of) {
        const bySession = new Map(get().bySession);
        for (const [id, items] of bySession) {
          if (!of(id)) continue;
          for (const item of items) closed.set(item.id, { session: id, incarnation: incarnationOf(item) });
          bySession.delete(id);
        }
        for (const p of partitions.values()) for (const held of [p.sessions, p.feed, p.mirrored, p.raised, p.buffer]) for (const id of [...(held?.keys() ?? [])]) if (of(id)) held!.delete(id);
        const stored = new Map([...get().stored].filter(([, record]) => !of(record.row)));
        set({ bySession, ...(stored.size !== get().stored.size && { stored }), pendingReplacements: buffered(), version: get().version + 1, ...forgetting(bySession) });
      },
      applyNotified({ delivery }) {
        if (delivery !== 'in-app') set({ notificationDelivery: delivery });
      },
      loadRequest(client, item) {
        const incarnation = incarnationOf(item);
        if (replacedSince(item)) return Promise.resolve(); // RW1: a replaced incarnation's card reads nothing
        if (get().requests.has(item.id)) return Promise.resolve();
        const keep = (event: SessionEvent | null, asked?: LaneAAsked) => {
          if (event !== null && asked !== undefined) askedBy.set(event, asked);
          reads.set(item.id, { incarnation, value: event });
          set({ requests: new Map(get().requests).set(item.id, event) });
        };
        const { requestId } = item.request;
        if (requestId === null) {
          keep(null);
          return Promise.resolve();
        }
        const held = inFlight.get(item.id);
        if (held?.incarnation === incarnation) return held.promise;
        const ticket = {};
        const current = () => inFlight.get(item.id)?.ticket === ticket; // RW1: its incarnation still listed (or never was)
        const read = () => client.invoke('attention.request', { appSessionId: item.appSessionId, requestId });
        const promise = (async () => {
          let result = await read();
          if (!result.ok && current()) {
            console.warn(`[attention] attention.request ${item.id} unavailable; retrying once`, result.error);
            await new Promise((resolve) => setTimeout(resolve, REQUEST_RETRY_MS));
            if (current()) result = await read();
          }
          if (!current()) return;
          inFlight.delete(item.id);
          if (result.ok) return keep(result.value.event, result.value.asked);
          console.warn(`[attention] attention.request ${item.id} unavailable`, result.error);
          set({ unreadable: new Map(get().unreadable).set(item.id, result.error.message) });
          keep(null);
        })();
        inFlight.set(item.id, { incarnation, ticket, promise });
        return promise;
      },
      retryRequest(client, item) {
        if (!get().unreadable.has(item.id)) return get().loadRequest(client, item);
        const requests = new Map(get().requests);
        const unreadable = new Map(get().unreadable);
        requests.delete(item.id);
        unreadable.delete(item.id);
        set({ requests, unreadable });
        return get().loadRequest(client, item);
      },
      setDraft(item, draft) {
        set({ questions: withQuestion(get(), item, { draft }) });
      },
      setElicitationDraft(id, values) {
        set({ elicitationDrafts: new Map(get().elicitationDrafts).set(id, values) });
      },
      setTextDraft(id, text) {
        const textDrafts = new Map(get().textDrafts);
        if (text === null) textDrafts.delete(id);
        else textDrafts.set(id, text);
        set({ textDrafts });
      },
      recordReceipt(appSessionId, call, receipt) {
        const held = get().receipts.get(appSessionId)?.get(call);
        if (sameReceipt(held, receipt) || ('settled' in receipt && held !== undefined && !('settled' in held))) return;
        set({ receipts: new Map(get().receipts).set(appSessionId, new Map(get().receipts.get(appSessionId)).set(call, receipt)) });
      },
      forgetReceipts(appSessionId) {
        departures.set(appSessionId, departuresOf(appSessionId) + 1);
        if (!get().receipts.has(appSessionId)) return;
        const receipts = new Map(get().receipts);
        receipts.delete(appSessionId);
        set({ receipts });
      },
      holdSettling(appSessionId, entry) {
        const held = (get().settling.get(appSessionId) ?? []).filter((s) => s.id !== entry.id);
        set({ settling: new Map(get().settling).set(appSessionId, [...held, entry]) });
      },
      releaseSettling(appSessionId, id) {
        const held = get().settling.get(appSessionId);
        if (held === undefined || !held.some((s) => s.id === id)) return;
        const rest = held.filter((s) => s.id !== id);
        const settling = new Map(get().settling);
        if (rest.length > 0) settling.set(appSessionId, rest);
        else settling.delete(appSessionId);
        set({ settling });
      },
      forgetAnswersInFlight() {
        answering.clear();
      },
      deliver(item, answer, presented, delivered) {
        // RW1: an answer drawn for an incarnation the list has replaced since answers nothing: that request waits no more
        if (replacedSince(item)) return Promise.resolve('not_pending');
        const key = incarnationOf(item);
        const out = answering.get(key);
        if (out) return out.promise; // joining does not submit the caller's words
        const held = get().deliveries.get(item.id);
        if (held !== undefined && held.phase !== 'failed') return Promise.resolve(held.phase === 'sent' ? 'delivered' : held.phase === 'unconfirmed' ? 'unconfirmed' : 'not_pending'); // answered already
        const entry: Delivery = { phase: 'answering' };
        let mine: Delivery | null = entry; // this answer's entry as it last wrote it
        const owns = () => mine !== null && get().deliveries.get(item.id) === mine;
        const question = item.kind === 'question' || item.kind === 'async_input';
        const last = selectQuestion(get(), item)?.attempt;
        const earlier = last?.status.phase === 'unsure' ? last.answer : last?.earlier;
        const attempt = (status: QuestionAttempt['status']) => ({ answer, status, ...(earlier && status.phase !== 'sent' && { earlier }) });
        // The list can lose its entry before the port replies. Complete the incarnation's attempt regardless,
        // including a late result past the bound, but never write over another attempt or another item's delivery.
        const write = (next: Delivery | null, uncertain = false) => {
          const patch: Partial<AttentionState> = {};
          if (owns()) {
            const deliveries = new Map(get().deliveries);
            if (next === null) deliveries.delete(item.id);
            else deliveries.set(item.id, next);
            patch.deliveries = deliveries;
          }
          if (question && selectQuestion(get(), item)?.attempt?.status === mine) {
            patch.questions = withQuestion(get(), item, { attempt: attempt(uncertain ? { phase: 'unsure' } : next ?? { phase: 'not_pending' }) });
          }
          mine = next;
          if (patch.deliveries || patch.questions) set(patch);
        };
        set({ deliveries: new Map(get().deliveries).set(item.id, entry), ...(question && { questions: withQuestion(get(), item, { attempt: attempt(entry) }) }) });
        const departed = departuresOf(item.appSessionId);
        // `late`: past the bound, the card saying it is unconfirmed
        const conclude = (result: CommandResult<'session.answer'>, late: boolean): Outcome => {
          const refusal = refusalOf(result);
          // Past the bound only a result that says what became of the answer changes the card: a failure that names no
          // refusal (a broken call) proves nothing, and a Retry of an answer already applied would be a second one.
          if (!result.ok && (refusal === ANSWER_UNCONFIRMED || (late && refusal === null))) {
            if (!late) write({ phase: 'unconfirmed', detail: result.error.message });
            return 'unconfirmed';
          }
          if (refusal === REQUEST_CHANGED && !result.ok) {
            // the request stands under a new event: the one shown is dropped and read again, and the person answers that
            const reload = owns();
            write({ phase: 'failed', detail: result.error.message, answer: null });
            if (!reload) return 'write_failed';
            const requests = new Map(get().requests);
            requests.delete(item.id);
            reads.delete(item.id);
            set({ requests });
            answerPort.reload(item);
            return 'write_failed';
          }
          const outcome: Outcome = result.ok ? result.value.outcome : 'write_failed';
          const call = questionCall(item);
          // its session has not left this window meanwhile, nor (RW1) has its item been replaced by a later incarnation, whose
          // row a receipt of this answer must not speak for
          const stayed = departuresOf(item.appSessionId) === departed && !replacedSince(item);
          if (outcome === 'delivered') {
            // the receipt is the answer's, whether or not its item is still listed (an asynchronous question's leaves at once)
            const receipt = receiptOfAnswer(item, answer);
            if (call !== null && receipt !== null && stayed) get().recordReceipt(item.appSessionId, call, receipt);
            write({ phase: 'sent' });
            if (stayed) delivered?.();
          } else if (outcome === 'not_pending') {
            if (answerPort.terminalOnly(item)) write(null); // P5 O9 M6: the terminal's to answer, still pending
            else {
              // RW12: the feed can remove a permission before its losing press
              // returns. There is then no card left to show the delivery.
              const words = stayed && item.kind === 'permission' && answer.kind === 'permission' && !isTerminals(item) && !closed.has(item.id)
                ? answerPort.latePermission?.(item, answer, owns(), presented)
                : undefined;
              // decisions 8a and 8b: the question's or plan's row says so past the card's two seconds, until its own
              // answers or outcome arrive; a receipt already held (a settlement's own words, an answer, a dismissal)
              // says more and stays
              const elsewhere = answeredCall(item);
              if (elsewhere !== null && stayed && get().receipts.get(item.appSessionId)?.get(elsewhere) === undefined) get().recordReceipt(item.appSessionId, elsewhere, { settled: ANSWERED_ELSEWHERE });
              const said: Delivery = { phase: 'not_pending', ...(words && { words }) };
              write(said);
              setTimeout(() => {
                if (get().deliveries.get(item.id) === said) set({ deliveries: new Map(get().deliveries).set(item.id, { phase: 'closed' }) });
              }, NOT_PENDING_MS);
            }
          } else {
            // Lane A identifies an unknown outcome in the error's issues; its displayed words are not a protocol.
            const uncertain = !result.ok && (result.error.issues as { unknown?: unknown } | undefined)?.unknown !== undefined;
            write({ phase: 'failed', detail: result.ok ? null : result.error.message, answer, ...(presented !== undefined && { presented }), ...(delivered && { delivered }), ...(uncertain && { unsure: true as const }) }, uncertain);
          }
          return outcome;
        };
        const ticket = {};
        const sent = (async (): Promise<Outcome> => {
          const sending = answerPort.send(item, answer, presented);
          const words = answerPort.unconfirmedWords(item);
          let timer: ReturnType<typeof setTimeout> | undefined;
          const overdue = words === null ? null : new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ANSWER_CONFIRM_MS)));
          const result = await (overdue === null ? sending : Promise.race([sending, overdue]));
          clearTimeout(timer);
          if (answering.get(key)?.ticket === ticket) answering.delete(key);
          if (result !== null) return conclude(result, false);
          write({ phase: 'unconfirmed', detail: words! });
          void sending.then((settled) => conclude(settled, true), (error: unknown) => console.warn(`[attention] the answer to ${item.id} stays unconfirmed`, error));
          return 'unconfirmed';
        })();
        answering.set(key, { ticket, promise: sent });
        return sent;
      },
    };
  });
}

export const useAttention = createAttentionStore();

const EMPTY: AttentionItem[] = [];

// UC-1 (U1a's Interfaces §A): what waits in a session's list, by the one predicate, each reading memoised per list so a
// component gets the same object until the list changes. `selectPendingOf` keeps its name: the items for which `waits`
// holds (an answered request is not among them).
const openCache = new WeakMap<AttentionItem[], AttentionItem[]>();
export function selectPendingOf(state: Pick<AttentionState, 'bySession'>, appSessionId: AppSessionId): AttentionItem[] {
  const items = state.bySession.get(appSessionId);
  if (!items) return EMPTY;
  let open = openCache.get(items);
  if (!open) openCache.set(items, (open = items.filter(waits)));
  return open;
}

const NO_CALLS: ReadonlyMap<ToolUseId, AttentionItem> = new Map();
const callsCache = new WeakMap<AttentionItem[], ReadonlyMap<ToolUseId, AttentionItem>>();
/** The session's waiting requests by the tool call each names (`waitingByCall`). */
export function selectWaitingByCall(state: Pick<AttentionState, 'bySession'>, appSessionId: AppSessionId): ReadonlyMap<ToolUseId, AttentionItem> {
  const items = state.bySession.get(appSessionId);
  if (!items) return NO_CALLS;
  let calls = callsCache.get(items);
  if (!calls) callsCache.set(items, (calls = waitingByCall(items)));
  return calls;
}

// UX wave U1b (Interfaces §A): the session's waiting requests oldest first, and the calls its transcript marks as
// waiting rows, by the shared rule, memoised per list as the readings above.
const requestsCache = new WeakMap<AttentionItem[], AttentionItem[]>();
export function selectWaitingRequests(state: Pick<AttentionState, 'bySession'>, appSessionId: AppSessionId): AttentionItem[] {
  const items = state.bySession.get(appSessionId);
  if (!items) return EMPTY;
  let requests = requestsCache.get(items);
  if (!requests) requestsCache.set(items, (requests = waitingRequests(items)));
  return requests;
}
const NO_FORMS: ReadonlySet<ToolUseId> = new Set();
const formsCache = new WeakMap<AttentionItem[], ReadonlySet<ToolUseId>>();
export function selectWaitingForms(state: Pick<AttentionState, 'bySession'>, appSessionId: AppSessionId): ReadonlySet<ToolUseId> {
  const items = state.bySession.get(appSessionId);
  if (!items) return NO_FORMS;
  let forms = formsCache.get(items);
  if (!forms) formsCache.set(items, (forms = waitingForms(items)));
  return forms;
}

// The Needs-you rows, recomputed only when either input's version moves, so a component gets the same array until
// then. The memo is held per attention map (a store's own), so two stores never share an entry, and within it per
// records map (perf-under-load M7, board 951): the sidebar passes its list's records with their own version while
// another reader passes every record, and each keeps its own memo, so neither reading throws the other's away. P5 O7 M6:
// another machine's listed rows stand in for records (`listed`, the sessions store's, memoised by identity), and the rows
// split in two: `selectNeedsYou`'s are live, the ones every count and ⌘⇧J read; `selectGreyedNeedsYou`'s are a greyed
// machine's, drawn after them and counted nowhere.
type RecordsInput = { records: ReadonlyMap<AppSessionId, SessionRecord>; recordsVersion: number; listed?: ReadonlyMap<AppSessionId, ListedSession> };
type AttentionInput = Pick<AttentionState, 'bySession' | 'version' | 'greyed'> & Partial<Pick<AttentionState, 'answerable'>>;
interface RowsMemo { attention: number; records: number; listed: RecordsInput['listed']; live: NeedsYouRow[]; greyed: NeedsYouRow[] }
const rowsMemo = new WeakMap<object, WeakMap<RecordsInput['records'], RowsMemo>>(); // attention map, then records map
function needsYouRows(state: AttentionInput, sessions: RecordsInput): RowsMemo {
  let byRecords = rowsMemo.get(state.bySession);
  if (!byRecords) rowsMemo.set(state.bySession, (byRecords = new WeakMap()));
  const memo = byRecords.get(sessions.records);
  if (memo && memo.attention === state.version && memo.records === sessions.recordsVersion && memo.listed === sessions.listed) return memo;
  const rows = needsYou(state.bySession, sessions.records, { listed: sessions.listed, greyed: state.greyed, answerable: state.answerable });
  const next = { attention: state.version, records: sessions.recordsVersion, listed: sessions.listed, live: rows.filter((r) => !r.greyed), greyed: rows.filter((r) => r.greyed) };
  byRecords.set(sessions.records, next);
  return next;
}
export const selectNeedsYou = (state: AttentionInput, sessions: RecordsInput): NeedsYouRow[] => needsYouRows(state, sessions).live;
export const selectGreyedNeedsYou = (state: AttentionInput, sessions: RecordsInput): NeedsYouRow[] => needsYouRows(state, sessions).greyed;

export const selectOldestNeedsYou = (state: AttentionInput, sessions: RecordsInput) => selectNeedsYou(state, sessions)[0] ?? null;
export const selectCountNeedsYou = (state: AttentionInput, sessions: RecordsInput) => selectNeedsYou(state, sessions).length;
