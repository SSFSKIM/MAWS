// What a session's own events say of its last turn (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Bindings 3
// and 4): what it does or how it ended, the last words it wrote to the person, and what it handed over. Pure, over the
// transcript store's state, and read once per change of it: a batch of streamed words that changed no turn gives the
// same value. Nothing here reads a store or a clock, and nothing is guessed: what the loaded turns do not hold is null.
//
// What still fails is the tool rows' rule (docs/doperpowers/specs/2026-12-23-tool-rows-design.md, binding 10), taken from the
// turn's last line in the conversation, in its words and its order: this file has no rule of its own, so the two agree.
import type { SessionEvent } from '@shared/graph/events';
import { relayedMessageOf } from '@shared/owner/relayed';
import { finishedTextOf, messageOfCall } from '@shared/owner/to-human-items';
import { markFreeText, previewLine } from '@shared/owner/preview';
import { plainLine } from '@shared/owner/plain-line';
import { stripAnsi } from '@shared/wire/ansi';
import { isUnread } from '../../transcript/model/cut'; // RW5
import { expandedTurnRows, turnRows } from '../../transcript/model/derive';
import { rowId } from '../../transcript/model/keys';
import type { TranscriptState, TurnState } from '../../transcript/model/reduce';
import type { Cell, Row, RowId, TurnId, TurnOutcome } from '../../transcript/model/rows';

/** Words the session wrote: a message to the person, or, for a session that writes none, its own last text. */
export interface Said {
  text: string; // in plain words, on one line
  at: string;
  toPerson: boolean; // a message to them, or the answer that ended a turn
  row: RowId;
  turnId: TurnId;
}

/** A step that still fails: the row it goes to, its words and its reason. */
export type Failure = TurnOutcome['failed'][number] & { turnId: TurnId };

export interface LastTurn {
  turnId: TurnId;
  state: 'working' | 'completed' | 'stopped' | 'failed';
  startedAt: string;
  endedAt: string | null;
  activity: string | null; // the running call in its row's words, or what it writes; null while nothing says
  failures: readonly Failure[]; // what still fails, on a turn that is over
  error: string | null; // why a turn that failed did, in the engine's words
}

export interface SaidAndDone {
  turn: LastTurn | null;
  said: Said | null;
  asked: string | null; // when the newest turn someone's message started began, of those that are over; null while none of the loaded ones is
}

const NOTHING: SaidAndDone = { turn: null, said: null, asked: null };
const SAID_MAX = 600;

const memo = new WeakMap<TranscriptState['memo'], { order: TranscriptState['order']; last: number; cut: TranscriptState['cut'] /* RW5: an earlier turn's words can come whole */; value: SaidAndDone }>();

export function saidAndDone(state: TranscriptState | undefined): SaidAndDone {
  if (state === undefined || state.order.length === 0) return NOTHING;
  const id = state.order.findLast((turn) => state.turns.get(turn)!.accepted) ?? null; // a prompt on its way has started nothing yet
  if (id === null) return NOTHING;
  const turn = state.turns.get(id)!;
  const kept = memo.get(state.memo);
  if (kept !== undefined && kept.order === state.order && kept.last === turn.version && kept.cut === state.cut && kept.value.turn?.turnId === id) return kept.value;
  const next: SaidAndDone = { turn: lastTurnOf(state, turn), said: lastSaid(state), asked: lastAsked(state) };
  const value = kept !== undefined && JSON.stringify(kept.value) === JSON.stringify(next) ? kept.value : next; // a change that says nothing new draws nothing
  memo.set(state.memo, { order: state.order, last: turn.version, cut: state.cut, value });
  return value;
}

function lastTurnOf(state: TranscriptState, turn: TurnState): LastTurn {
  let rows = turnRows(state, turn.id) ?? [];
  let line = dividerOf(rows);
  if (turn.state === 'open' && line?.expanded === false) rows = expandedTurnRows(state, turn.id); // the person folded a running turn: its calls are not among its rows
  line = dividerOf(rows) ?? line;
  const ended = turn.state === 'closed';
  const how = line?.state ?? (ended ? 'completed' : 'working');
  return {
    turnId: turn.id,
    state: how,
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    activity: how === 'working' ? activityOf(rows) : null,
    failures: how === 'working' || line === null ? NO_FAILURES : failuresOf(line, turn.id),
    error: how === 'failed' ? errorOf(rows) : null,
  };
}

// A turn the engine starts by itself (an agent's report, a command's end) goes on with what was asked, so it is no new one.
function lastAsked(state: TranscriptState): string | null {
  const id = state.order.findLast((turn) => state.turns.get(turn)!.state === 'closed' && state.turns.get(turn)!.origin !== 'engine');
  return id === undefined ? null : state.turns.get(id)!.startedAt;
}

type Divider = Extract<Row, { kind: 'divider' }>;
const dividerOf = (rows: readonly Row[]): Divider | null => rows.findLast((row): row is Divider => row.kind === 'divider') ?? null;

const NO_FAILURES: readonly Failure[] = [];
const failuresOf = ({ outcome }: Divider, turnId: TurnId): readonly Failure[] => (outcome.failed.length === 0 ? NO_FAILURES : outcome.failed.map((one) => ({ ...one, turnId })));

// The call that runs, the newest where several do, in its row's own words; else what the session writes.
function activityOf(rows: readonly Row[]): string | null {
  let running: Cell | null = null;
  const take = (cell: Cell) => {
    if (cell.status === 'running' && !cell.background && cell.toolName !== 'thinking' && (running === null || running.startedAt <= cell.startedAt)) running = cell;
  };
  for (const row of rows) {
    if (row.kind === 'group') row.cells.forEach(take);
    else if (row.kind === 'cell') take(row);
  }
  if (running !== null) return callWords(running);
  const last = rows.findLast((row) => row.kind !== 'divider');
  if (last?.kind === 'thinking' && last.live) return LAST_TURN_COPY.thinking;
  return last?.kind === 'assistant_text' && last.live ? LAST_TURN_COPY.writing : null;
}
// A command by the description its caller gave it, else by itself without the time its row counts, which the card has.
function callWords({ detail, label }: Cell): string {
  if (detail.kind !== 'shell') return label;
  const described = detail.description?.trim();
  if (described) return described;
  const [line = ''] = detail.command.trim().split('\n');
  return line === '' ? label : LAST_TURN_COPY.running(line);
}
export const LAST_TURN_COPY = { thinking: 'Thinking', writing: 'Writing', running: (command: string) => `Running ${command}` } as const;

const errorOf = (rows: readonly Row[]): string | null => {
  const row = rows.findLast((one): one is Extract<Row, { kind: 'error' }> => one.kind === 'error' && one.severity === 'error');
  return row === undefined ? null : (row.text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? null);
};

// The newest words to the person. A message to them is one wherever it stands, but a subagent's gives way to the text its
// turn ended with after it, since a subagent does not answer for the turn; the text that ended a turn is one where
// the turn sent none; and what a turn still writes is not, while an earlier turn has either. A session whose loaded turns
// hold neither gives the last text it wrote, which is said to be no more than that.
function lastSaid(state: TranscriptState): Said | null {
  let commentary: Said | null = null;
  const between = betweenTurns(state);
  for (let at = state.order.length - 1; at >= 0; at -= 1) {
    const turn = state.turns.get(state.order[at]!)!;
    const message = between.get(turn.id) ?? messageIn(turn);
    if (message !== null) return message;
    const text = textIn(turn);
    if (text === null) continue;
    if (turn.state === 'closed') return { ...text, toPerson: true };
    commentary ??= text;
  }
  return commentary;
}

// RW5: the words of an event held light end where they were cut
const asHeld = (event: SessionEvent, text: string): string => (isUnread(event) ? `${text}…` : text);

// A subagent's message that came while no turn ran, by the turn it stands after: the newest there
function betweenTurns(state: TranscriptState): Map<TurnId, Said> {
  const said = new Map<TurnId, Said>();
  for (const event of state.loose) {
    const turn = state.placement.get(event.id);
    const found = turn == null ? null : relayedIn(event, turn);
    if (found !== null) said.set(found.turnId, found);
  }
  return said;
}

function relayedIn(event: SessionEvent, turnId: TurnId): Said | null {
  const message = relayedMessageOf(event);
  const text = message === null ? null : plainWords(message.text);
  return text === null ? null : { text: asHeld(event, text), at: event.at, toPerson: true, row: rowId.relayed(event.id), turnId };
}

function messageIn(turn: TurnState): Said | null {
  const results = new Map<string, { isError: boolean }>(); // read before its call, the events being walked back
  let answered = false; // the turn wrote on after here, and ended
  let relayed: Said | null = null; // a subagent's before that
  for (let i = turn.events.length - 1; i >= 0; i -= 1) {
    const event = turn.events[i]!;
    if (event.parentToolUseId !== null) continue;
    const from = relayedIn(event, turn.id);
    if (from !== null && !answered) return from;
    relayed ??= from;
    if (turn.state === 'closed' && event.kind === 'assistant.block.complete') answered ||= plainWords(finishedTextOf(event)?.text ?? '') !== null;
    if (event.kind === 'tool.result') {
      results.set(event.toolUseId, event);
      continue;
    }
    if (event.kind === 'tool.use') {
      const message = messageOfCall(event, results.get(event.toolUseId));
      const text = message?.state === 'sent' ? plainWords(message.text) : null;
      if (text !== null) return relayed ?? { text: asHeld(event, text), at: event.at, toPerson: true, row: rowId.toHuman(event.toolUseId), turnId: turn.id };
    }
  }
  return null;
}

function textIn(turn: TurnState): Said | null {
  for (let i = turn.events.length - 1; i >= 0; i -= 1) {
    const event = turn.events[i]!;
    if (event.kind !== 'assistant.block.complete') continue;
    const finished = finishedTextOf(event);
    const text = finished === null ? null : plainWords(markFreeText(finished.text));
    if (text !== null) return { text: asHeld(event, text), at: event.at, toPerson: false, row: rowId.text(event.apiMessageId, event.blockIndex), turnId: turn.id };
  }
  return null;
}

// Several lines as one run of words, the marks Markdown draws with taken out; a fence and a table's rule say nothing here.
export function plainWords(text: string): string | null {
  const words: string[] = [];
  let length = 0;
  for (const raw of stripAnsi(text).split('\n')) {
    const line = raw.trim();
    if (line === '' || /^(```|~~~|[-|:\s]+$)/.test(line)) continue;
    const plain = plainLine(line);
    if (plain === '') continue;
    words.push(plain);
    length += plain.length + 1;
    if (length >= SAID_MAX) break;
  }
  return words.length === 0 ? null : words.join(' ').slice(0, SAID_MAX);
}

/** What a digest holds of the last words, for a session whose transcript is not read yet. */
export const digestWords = (line: string | null): string | null => (line === null ? null : (plainLine(previewLine(line, SAID_MAX) ?? '') || null));

