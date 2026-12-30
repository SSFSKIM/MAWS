// The strings that are decisions (C6 execution document, "Copy"). Every user-visible string of the presentation
// model lives here so it can be reviewed in one place; the count semantics are what §5.3 binds.
import type { DenialKind } from '@shared/graph/enums';
import type { AskAnswer } from '@shared/maws/tools'; // E1
import type { Cell, SubagentStatus, ToolCategory, TurnOutcome } from './rows';
import { doing, past } from './inflect';
import { isCuaJsTool, MCP_TOOL } from './classify';
import { isWebFetch } from '@shared/engine/web-fetch'; // UX wave U3b
import type { BrowserActivity } from '@shared/browser/activity'; // E13
import { duration } from './time';
import { fateWords, type FateStep } from '@shared/sessions/fate'; // RW10 G7
import type { Arrival } from '@shared/engine/arrival-schema'; // UX wave U2

export const plural = (n: number, noun: string, nouns = `${noun}s`) => `${n} ${n === 1 ? noun : nouns}`;
const capitalise = (text: string) => (text.length === 0 ? text : text[0].toUpperCase() + text.slice(1));
export const baseName = (path: string) => path.split('/').filter((part) => part.length > 0).at(-1) ?? path;
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const kilo = (n: number) => `${Math.round(n / 1000)}k`;
const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// ---------------------------------------------------------------------------------------------------------------------
// Divider and turn summary

export interface DividerCopyInput {
  state: 'working' | 'completed' | 'stopped' | 'failed';
  cause?: 'crash' | 'message' | null; // E11: a stopped turn its engine process ended reads in the engine's words, not "You stopped"; UX wave U4a: one a message sent now ended reads so
  origin: 'human' | 'engine' | 'peer';
  opener?: { class: Arrival['class'] }; // UX wave U2 (l2-transcript-04): what opened a turn the person did not start
  durationMs: number;
  files?: readonly { added: number; removed: number }[]; // the files the turn changed, its agents' too
  outcome?: TurnOutcome; // what came of it, said once it has ended
  denied: number;
  autoDenied: number;
}

// The shortest span drawn as a figure: under it `duration` reads "0s", which says nothing (a running turn's Working, a
// thinking block's Thought; P5 O7 M10's follow-up)
const SHORTEST_FIGURE_MS = 1000;

// UX wave U2 (l2-transcript-04): the verb follows the turn's origin, but a turn the answer to an asynchronous question
// opened is the person's (U3's class `answer`), whatever origin the engine gave it. The word cut (T1, ruled; the
// architect's narrowing): on the turn's line no finished turn says it worked: a person's reads its duration alone
// ("3s · Ran an agent"), the engine's and a peer's keep who opened it ("Continued · 3s", "Peer session · 3s"), and how a
// turn ended keeps its words; the summary popover keeps every form's words ("Worked for", "Continued for").
function verb(input: Pick<DividerCopyInput, 'state' | 'origin' | 'opener' | 'durationMs' | 'cause'>, on: 'line' | 'summary'): string {
  const { state, durationMs, cause = null } = input;
  const origin = input.opener?.class === 'answer' ? 'human' : input.origin;
  const t = duration(durationMs);
  switch (state) {
    case 'working': return durationMs < SHORTEST_FIGURE_MS ? 'Working' : `Working for ${t}`;
    case 'completed':
      if (on === 'line') return origin === 'engine' ? `Continued · ${t}` : origin === 'peer' ? `Peer session · ${t}` : t;
      return origin === 'engine' ? `Continued for ${t}` : origin === 'peer' ? `Peer session worked for ${t}` : `Worked for ${t}`;
    case 'stopped': return cause === 'crash' ? `Stopped after ${t} (engine process exited)` : cause === 'message' ? `Ended for your message after ${t}` : `You stopped after ${t}`;
    case 'failed': return `Failed after ${t}`;
  }
}

// The turn's line (spec 2026-12-23, binding 10): `{verb and duration} · N files +N −N · N tests passed · #N · {what still
// fails} · N denied · N auto-denied`; a part is left out when it is empty. While the turn runs it reads its verb and the
// files so far. The view draws the counts in the diff's colours and each failure as a press that goes to its call.
export const dividerHead = (input: Pick<DividerCopyInput, 'state' | 'origin' | 'opener' | 'durationMs' | 'cause'>): string => verb(input, 'line');
export const linesOf = (files: DividerCopyInput['files'] = []): { added: number; removed: number } => files.reduce<{ added: number; removed: number }>((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 });
export const testsPassed = (tests: { passed: number }): string => `${tests.passed.toLocaleString('en-US')} ${tests.passed === 1 ? 'test' : 'tests'} passed`;
export const pullWords = (pull: TurnOutcome['pulls'][number]): string => (pull.state === 'merged' ? `${pull.name} merged` : pull.name);
// Past this many the rest are one count: the line says that more failed, and each stands red in its run
const FAILURES_NAMED = 3;
export const failuresNamed = <T,>(failed: readonly T[]): { named: readonly T[]; more: number } =>
  failed.length <= FAILURES_NAMED ? { named: failed, more: 0 } : { named: failed.slice(0, FAILURES_NAMED - 1), more: failed.length - FAILURES_NAMED + 1 };
export const moreFailed = (n: number): string => `${n} more failed`;

// A run's or a turn's lines as a caption trails them: `+33 −5`, a side left out when it is zero, '' for none.
export const lineCountsCopy = (counts: { added: number; removed: number }) =>
  [counts.added > 0 ? `+${counts.added}` : null, counts.removed > 0 ? `−${counts.removed}` : null].filter((part) => part !== null).join(' ');

export function dividerCopy(input: DividerCopyInput): string {
  const parts = [dividerHead(input)];
  const files = input.files ?? [];
  if (files.length > 0) parts.push([plural(files.length, 'file'), lineCountsCopy(linesOf(files))].filter((part) => part !== '').join(' '));
  if (input.state !== 'working' && input.outcome !== undefined) {
    const { tests, pulls, failed } = input.outcome;
    const { named, more } = failuresNamed(failed);
    parts.push(...(tests === undefined ? [] : [testsPassed(tests)]), ...pulls.map(pullWords), ...named.map(({ words }) => words), ...(more > 0 ? [moreFailed(more)] : []));
  }
  if (input.denied > 0) parts.push(`${input.denied} denied`);
  if (input.autoDenied > 0) parts.push(`${input.autoDenied} auto-denied`);
  return parts.join(' · ');
}

export interface TurnSummaryCopyInput extends Pick<DividerCopyInput, 'state' | 'cause' | 'origin' | 'opener' | 'durationMs'> {
  model: string | null;
  parts: readonly string[]; // UX wave U2 (O-15): every part of the turn's caption, ordered and uncapped
  denied: { kind: DenialKind }[];
  safeguard: { reviewed: number; flagged: number; notEvaluated: number };
  costUsd: number | null;
  tokens: number | null;
}

// The turn summary popover: the verb on its model, every part of what the turn did, the denied kinds, the auto mode
// line, the cost and the tokens.
export function turnSummaryCopy(input: TurnSummaryCopyInput): string {
  const head = verb(input, 'summary') + (input.model ? ` on ${input.model}` : '');
  const parts = [head];
  if (input.parts.length > 0) parts.push(capitalise(input.parts.join(', ')));
  if (input.denied.length > 0) parts.push(`${input.denied.length} denied (${[...new Set(input.denied.map((d) => d.kind))].join(', ')})`);
  if (input.safeguard.reviewed > 0) parts.push(`Auto mode reviewed ${plural(input.safeguard.reviewed, 'action')}, ${input.safeguard.flagged} flagged`);
  if (input.costUsd !== null && input.costUsd > 0) parts.push(`$${input.costUsd.toFixed(2)}`);
  if (input.tokens !== null && input.tokens > 0) parts.push(`${input.tokens.toLocaleString('en-US')} tokens`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------------------------------------------------
// Cells

export type CellLabelInput =
  | { kind: 'shell'; command: string; status: 'running' | 'done' | 'error' | 'stopped'; durationMs: number; background: boolean }
  | { kind: 'edit'; path: string; change: 'create' | 'update' | 'delete'; added: number; removed: number }
  | { kind: 'read'; paths: string[] }
  | { kind: 'denied'; subject: string; disposition: 'denied' | 'auto_denied' | 'stopped'; denialKind: DenialKind; reason: string | null; again?: boolean; approved?: boolean } // UX wave U1c: `again` and `approved` are read for `auto_denied` alone
  | { kind: 'generic'; toolName: string; category: ToolCategory; detail?: string | null; scope?: string | null }
  | { kind: 'moved'; name: string; durationMs: number }; // UX wave U4a (decision 33): a call the engine moved to the background so a message sent now could be read

// What the engine tells the model when the person says no is no reason of theirs; what they typed with it is
const DECLINED = /^The user doesn['’]t want to proceed with this tool use\b/;
function ownRefusal(reason: string | null): string | null {
  if (reason === null || !DECLINED.test(reason)) return reason;
  return /the user said:\s*([^\r\n]+)/.exec(reason)?.[1]?.trim() ?? null;
}

export function cellLabel(input: CellLabelInput): string {
  switch (input.kind) {
    case 'shell': {
      const t = duration(input.durationMs);
      if (input.background) return `Started \`${input.command}\` in the background`;
      switch (input.status) {
        case 'running': return `Running \`${input.command}\` for ${t}`;
        case 'done': return `Ran \`${input.command}\` in ${t}`;
        case 'error': return `Failed \`${input.command}\` in ${t}`;
        case 'stopped': return `Stopped \`${input.command}\` after ${t}`;
      }
      break;
    }
    case 'edit':
      if (input.change === 'create') return `Created ${input.path} +${input.added} −${input.removed}`;
      if (input.change === 'delete') return `Deleted ${input.path} +${input.added} −${input.removed}`;
      return `Edited ${input.path} +${input.added} −${input.removed}`;
    case 'read':
      return input.paths.length === 1 ? `Read ${baseName(input.paths[0])}` : `Read ${plural(input.paths.length, 'file')}`;
    case 'denied': {
      const said = ownRefusal(input.reason);
      const reason = said ? ` · ${said}` : '';
      switch (input.disposition) {
        case 'denied': return `Denied: \`${input.subject}\`${reason}`;
        case 'auto_denied': // UX wave U1c (Interfaces §A): blocked again, and approved, as the rule over the rows says (blocked.ts)
          return `Auto mode blocked${input.again ? ' again' : ''}: \`${input.subject}\`${input.denialKind === 'automode-parsing-error' ? ' · review unreadable' : reason}${input.approved ? ' · approved' : ''}`;
        case 'stopped': return `${stoppedLabel(input.subject, true)}${input.denialKind === 'automode-unavailable' ? ' · auto mode unavailable' : ''}`;
      }
      break;
    }
    case 'moved':
      return `Moved \`${input.name}\` to the background after ${duration(input.durationMs)}`;
    case 'generic': {
      if (isCuaJsTool(input.toolName)) return 'Used computer use'; // UX wave U12a: the computer-use plugin's call, under either name
      const detail = input.detail ?? null;
      if (isWebFetch(input.toolName)) return `Fetched ${detail ?? ''}`; // UX wave U3b (M5): the web plugin's fetch too, before the MCP form
      const mcp = MCP_TOOL.exec(input.toolName);
      if (mcp) return `Used ${mcp[1]} · ${mcp[2]}`;
      switch (input.toolName) {
        case 'Skill': return detail === null ? 'Ran a skill' : `Ran /${detail.replace(/^\//, '')}`; // UX wave U2 (decision 5): the row's words, once the view's
        case 'ToolSearch': return `Loaded ${plural(Number(detail ?? 0), 'tool')}`;
        case 'Grep': case 'Glob': return `Searched for \`${detail ?? ''}\`${input.scope ? ` in ${input.scope}` : ''}`;
        case 'WebSearch': return `Searched the web for ${detail ?? ''}`;
        case 'EnterPlanMode': return 'Entered plan mode';
        case 'EnterWorktree': return `Entered worktree ${detail ?? ''}`;
        case 'ExitWorktree': return 'Exited worktree';
        default: return `Used ${input.toolName}`;
      }
    }
  }
  return '';
}

// UX wave U1c (l4-approvals-12; Interfaces §A): the words of a call auto mode blocked beside its label: the button, and
// the one muted line under a row blocked again that still offers it (`call` is unused until a later landing names a call)
export const BLOCKED = {
  approve: 'Approve and retry',
  always: {
    command: 'A rule always denies this command. Change the rule or the mode to run it.', // the word cut (N100)
    call: 'A rule always denies this call. Change the rule or the mode to run it.', // the word cut (N101)
  },
} as const;

// UX wave U2 (decision 23, R2): one form for every stopped call, a member of its run or a call with no result in a closed
// turn: `Stopped: ` and the call's subject, in code marks but for a shell call's description, with no duration.
export const stoppedLabel = (subject: string, code: boolean) => (code ? `Stopped: \`${subject}\`` : `Stopped: ${subject}`);

// A stopped shell call whose command no short form fits (the U2a document, Interfaces §D)
export const STOPPED_COMMAND = 'Stopped a command';

export const shellFooter = (status: 'done' | 'error' | 'stopped', exitCode: number | null, durationMs: number) => {
  const t = duration(durationMs);
  if (status === 'stopped') return `Stopped after ${t}`;
  // the word cut (T22): exit 0 is the normal state, so a success reads its time alone
  if (exitCode === null) return status === 'error' ? `Failed · ${t}` : t;
  return exitCode === 0 ? t : `✕ Exit code ${exitCode} · ${t}`;
};

// Whether a finished thought's time is one its label says.
export const saysTime = (durationMs: number | null): durationMs is number => durationMs !== null && durationMs >= SHORTEST_FIGURE_MS;

// `Thought` alone where no time is known: history an engine before 2.1.287 wrote, or a block under a second, which some
// providers' thoughts are, their text sent whole at its end. The time since the entry before it is no stand-in: measured
// over recorded thoughts it runs over by a median of 2 s, and at worst by the minutes a retry or a sleep took.
export const thinkingLabel = (live: boolean, durationMs: number | null) => (live ? 'Thinking' : saysTime(durationMs) ? `Thought for ${duration(durationMs)}` : 'Thought');

// W8 (T1): a streaming block's label in the CLI's words (Claude Code 2.1.283, `cli.pretty.js`): the tier by how long the
// block has run, from 10, 20, 30 and 45 s (`Mo`, `Co`, `Io`, `_o` at :521212, chosen by `Lo` at :521223-521233), then
// the elapsed time. The word cut (T37): the CLI's ` with {effort} effort` is left out, the model chip's and menu's.
const THINKING_TIERS: readonly (readonly [number, string])[] = [[45_000, 'Deep in thought'], [30_000, 'Thinking some more'], [20_000, 'Thinking more'], [10_000, 'Still thinking']];
const thinkingTier = (elapsedMs: number) => THINKING_TIERS.find(([from]) => elapsedMs >= from)?.[1] ?? 'Thinking';
export const liveThinkingLabel = (elapsedMs: number) => `${thinkingTier(elapsedMs)} · ${duration(elapsedMs)}`;
// How far the label has turned to the CLI's warning yellow (`--thinking-warm`): not before 10 s, wholly from 20 s, in eighths (the spinner's
// thinking intensity, `Tn` at :521172-521179, which colours its thinking text toward the theme's warning by `pC`'s
// eighths, :655065-655068, through `Do` at :521347 and the colour at :521357).
export const thinkingWarmth = (elapsedMs: number) => Math.round(Math.min(Math.max((elapsedMs - 10_000) / 10_000, 0), 1) * 8) / 8;

// UX wave U2 (O-29; the U2a document, Interfaces §E and Reported 2; l4-approvals-04's words, which U1b's row reads from
// here): what a call reads while it waits for the person's permission. A shell call, its description, or its command's
// first line in code marks where it gave none (the card beside it holds the command whole); a file change, the file's name; any other call, its tool's name (an MCP tool's `{server} · {tool}`).
export function waitingLabel(cell: Cell): string {
  const head = 'Waiting for your approval: ';
  const said = cell.detail.kind === 'shell' ? cell.detail.description?.trim().split(/\r?\n/, 1)[0] : undefined;
  if (said) return head + lowerFirst(said);
  if (cell.detail.kind === 'shell') return `${head}\`${cell.detail.command.trim().split(/\r?\n/, 1)[0]}\``;
  if (cell.detail.kind === 'edit') return head + baseName(cell.detail.filePath);
  const mcp = MCP_TOOL.exec(cell.toolName);
  return head + (mcp ? `${mcp[1]} · ${mcp[2]}` : cell.toolName);
}

export const SAFEGUARD_LINE = { skipped: 'Auto mode · review skipped', not_flagged: 'Auto mode · reviewed · not flagged', flagged: 'Auto mode · flagged', not_evaluated: 'Auto mode · not reviewed' } as const;

// ---------------------------------------------------------------------------------------------------------------------
// Subagents, agent messages, plans, questions, slots, boundaries, errors

// `exited` (UX wave U3b, M5, decision 19): a row whose agents all ended with the session's process, a stopped row
// whose sentence is U8's words for the same fact. The word cut (T86, the owner's ruling): the descriptions the parent
// gave, with no verb while they work (the view's spinner says so) or once they finished; errors and a stop keep their
// words, and so does the exit (N104), since the agents did not finish.
export function subagentSentence(names: string[], status: SubagentStatus | 'exited'): string {
  const subject = names.length <= 3 ? list(names) : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  switch (status) {
    case 'started': case 'working': case 'finished': case 'unknown': return subject;
    case 'finished_with_errors': return `${subject} · with errors`;
    case 'stopped': return `${subject} · stopped`;
    case 'exited': return `${subject} ended with the session`;
  }
}
// Tool rows (spec 2026-12-23, binding 6): a row of agents
export const AGENTS = {
  started: (n: number) => `Started ${plural(n, 'agent')}`,
  working: (n: number) => `${n} still working`, failed: (n: number) => `${n} failed`, stopped: (n: number) => `${n} stopped`,
  state: { started: 'Working', working: 'Working', finished: 'Finished', finished_with_errors: 'Failed', stopped: 'Stopped', unknown: 'Was running then' },
  unknown: (n: number) => `${plural(n, 'agent')} ${n === 1 ? 'was' : 'were'} running then`,
  open: (name: string) => `Open ${name}`,
  steps: (n: number) => plural(n, 'step'),
} as const;

// UX wave U3 (O-12; the U3a document, Interfaces D): every message between agents and sessions is one line, `<who>:
// <preview>`, and a hand-back `Report from <agent>: <first line>`. The lead mark is the view's and never in the text; a
// peer is `@<name>`, a subagent its title. The word cut (T73, ruled 2026-11-20): a message leads with its direction's
// arrow (← from, → to) where it read "Message from" and "Sent to", which stay its accessible lead (`named`); a report
// keeps its words and the › mark.
export const MESSAGE_LINE = { from: '←', to: '→', report: 'Report from', mark: '›', named: { from: 'Message from', to: 'Sent to' } } as const;
const messageLine = (who: string, preview: string) => `${who}: ${preview}`;
// A message's arrow and the words it stands for, by whether it comes in from the party its line names or goes out to it,
// whatever its routing
export function messageArrow(row: { flow: 'in' | 'out' }): '←' | '→' {
  return row.flow === 'out' ? MESSAGE_LINE.to : MESSAGE_LINE.from;
}
export const messageArrowWords = (arrow: '←' | '→') => (arrow === MESSAGE_LINE.from ? MESSAGE_LINE.named.from : MESSAGE_LINE.named.to);

export const agentMessageCopy = (direction: 'to_child' | 'from_child' | 'between', name: string | null, text: string) =>
  messageLine(direction === 'between' ? 'parent' : (name ?? 'agent'), text);

// UX wave U3 (UC-2, "The rows"; the U3a document, Interfaces D): the notice line, led by a dot in its outcome's colour
// (the view's), and the consent line on the person's own "Approve and retry".
export const NOTICE = {
  mark: '●',
  schedule: (firstLine: string | null) => (firstLine === null ? 'Scheduled' : `Scheduled · ${firstLine}`), // the word cut (T68)
  answered: (words: string) => `answered: ${words}`,
  dismissed: 'dismissed', // the bridge's dismissal of a question (decision 18)
  wake: 'Woken to read a message', // the word cut (T70)
  plugin: (name: string, firstLine: string) => `Prompt from the ${name} plugin · ${firstLine}`, // the engine's own name for it, in its terminal
  openOutput: 'Open output',
} as const;
// A notice's line as copied: its text and, where the engine gave one, its duration in the turn line's words.
export const noticeLine = (row: { text: string; durationMs: number | null }) => (row.durationMs === null ? row.text : `${row.text} · ${duration(row.durationMs)}`);
export const CONSENT = { approved: 'You approved' } as const; // then the subject as inline code

export const PLAN_OUTCOME_BADGE = { implement: 'Approved', clear_and_implement: 'Approved, context cleared', keep_planning: 'Kept planning' } as const; // the word cut (T90)
export const planBadge = (outcome: keyof typeof PLAN_OUTCOME_BADGE | null, feedback: string | null) =>
  outcome === null ? 'Pending' : outcome === 'keep_planning' && feedback ? `${PLAN_OUTCOME_BADGE.keep_planning}: ${feedback}` : PLAN_OUTCOME_BADGE[outcome];

export const PLAN = { heading: 'Plan', showMore: 'Show more', showLess: 'Show less' } as const;
// UX wave U1b (decision 10): `dismissed`, every line of a question dismissed or declined whole; `skipped` stays an ask's
// line for a question passed over.
export const QUESTION = { heading: 'Question', notAnswered: 'Not answered', skipped: 'Skipped', dismissed: 'Dismissed' } as const;

// The question sheet's C3 M5 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §I; the composite's §8.1;
// the look's frame 3): a sheet call's row. The head line says what the call did; a line reads its question, or after
// the outcome its receipt (`q7 Auth method → OAuth`). The composite fixes "Asked 3 questions", "Revised below",
// "Dismissed", "Withdrawn" and "Open"; the writer settled the head line's other forms, "N more", "Not asked" and
// "queued"; the rest are this child's own until the owner sees the built look (M6).
export const SHEET_ROW = {
  arrow: '→',
  open: 'Open',
  openName: (id: string) => `Open ${id}`, // Open's accessible name, its line's id with it: every line has its own
  revisedBelow: 'Revised below',
  notAsked: 'Not asked',
  dismissed: 'Dismissed',
  withdrawn: 'Withdrawn',
  queued: 'queued', // an answer or a dismissal the record holds and the session has not taken yet
  more: (n: number) => `${n} more`,
  nothing: 'Nothing done', // a call whose result's first line is "Nothing done."
  // what a call did is said only where its result says it: a call with no result yet, one whose result says its outcome
  // is not known, and one the engine refused are said whole, whatever its entries (asks, revises, a withdrawal alone)
  running: 'Changing the sheet',
  unknown: 'Outcome not known yet', // the result's own first line (X7), without its stop
  refused: 'Did not change the sheet',
  // The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F39): the line MAWS's ring
  // draws where the history holds the ring alone (the live route), naming no question; it stands until the owner reads it
  ring: 'Answers from your sheet',
} as const;
const asked = (n: number) => (n === 1 ? 'Asked a question' : `Asked ${n} questions`);
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * A sheet call's head line: "Asked 3 questions", "Revised q5", "Asked a question, revised q5", "Withdrew q6", and the
 * like, from the ids its result confirmed. A call with no result yet, one whose outcome is not known, and one the engine
 * refused whole have their own words.
 */
export function sheetHead(row: { state: 'running' | 'done' | 'nothing' | 'unknown' | 'error'; lines: readonly { id: string | null; revises: boolean; place: string }[]; withdrew: readonly string[] }): string {
  if (row.state !== 'done') return { nothing: SHEET_ROW.nothing, running: SHEET_ROW.running, unknown: SHEET_ROW.unknown, error: SHEET_ROW.refused }[row.state];
  const added = row.lines.filter((line) => line.place !== 'refused' && !line.revises).length;
  const revised = row.lines.flatMap((line) => (line.place !== 'refused' && line.revises && line.id !== null ? [line.id] : []));
  const parts = [
    ...(added > 0 ? [asked(added)] : []),
    ...(revised.length > 0 ? [`Revised ${revised.join(', ')}`] : []),
    ...(row.withdrew.length > 0 ? [`Withdrew ${row.withdrew.join(', ')}`] : []),
  ];
  return parts.map((part, at) => (at === 0 ? part : lowerFirst(part))).join(', ');
}

/** What a notice says of a sheet delivery, from its block's ids: "answered: q4, q5", "answered: dismissed q9". */
export function sheetDeliveryWords(answered: readonly string[], dismissed: readonly string[]): string {
  const dismissal = dismissed.length === 0 ? null : `${NOTICE.dismissed} ${dismissed.join(', ')}`;
  return NOTICE.answered(answered.length === 0 ? (dismissal ?? '') : dismissal === null ? answered.join(', ') : `${answered.join(', ')}; ${dismissal}`);
}

export const requestSlotPlaceholder = (subject: string) => `Waiting for you · ${subject} · answer in the composer`;

export type BoundaryCopyInput =
  | { kind: 'compaction'; preTokens: number; postTokens: number | null; trigger: string; historical: boolean }
  | { kind: 'reset'; trigger: string | null }
  | { kind: 'retraction'; reason: string; fallbackModel: string | null }
  | { kind: 'rewind'; hiddenRows: number; revealed: boolean };

// The word cut (T49): a reset reads what reset it, a clear reads Cleared; a trigger MAWS does not know follows the word
const RESET_TRIGGERS: Record<string, string> = { plan_approved: 'Reset after plan approval', plan_approval: 'Reset after plan approval', clear: 'Cleared', cleared: 'Cleared' };

// The word cut (T48, T49, T50, T52): the figures and the count stay, the words around them shorten; a compaction reads
// the same live and from history. A continued branch's sentence waits on its line (BRANCH_HISTORY_DETAIL).
export function boundaryCopy(input: BoundaryCopyInput): string {
  switch (input.kind) {
    case 'compaction':
      return `Compacted · ${kilo(input.preTokens)} → ${input.postTokens === null ? '?' : kilo(input.postTokens)}`;
    case 'reset':
      return input.trigger === null ? 'Reset' : (RESET_TRIGGERS[input.trigger] ?? `Reset · ${input.trigger}`);
    case 'retraction':
      if (input.reason === 'transcript_branch') return 'Continued from an earlier point';
      return `Response retracted${input.reason === '' ? '' : ` · ${input.reason}`}${input.fallbackModel ? ` · switched to ${input.fallbackModel}` : ''}`;
    case 'rewind':
      return `${rewindLabel(input.hiddenRows)} · ${REWIND_TOGGLE[input.revealed ? 'hide' : 'show']}`;
  }
}

export const BRANCH_HISTORY_DETAIL = 'Later messages from the previous path are no longer part of the current conversation history';

// The rewind boundary's line without its toggle, and the toggle (the row renders the toggle as a button).
export const rewindLabel = (hiddenRows: number) => `Rewound · ${hiddenRows} hidden`;
export const REWIND_TOGGLE = { show: 'Show', hide: 'Hide' } as const;
export const NOT_IN_CONTEXT = 'Not in context'; // a revealed rewound branch: the model no longer has it

export const retryCopy = (attempt: number, max: number | null, status: number | null, error: string) =>
  `Retrying (${attempt}/${max ?? '?'}) · ${status === null ? '' : `${status} `}${error}`;
export const reconnectCopy = (phase: 'attempting' | 'reconnected' | 'failed', attempt: number, max: number | null, reason: string | null) =>
  phase === 'attempting' ? `Reconnecting (${attempt}/${max ?? '?'})…` : phase === 'reconnected' ? 'Reconnected' : `Could not reconnect${reason ? ` · ${reason}` : ''}`;
// C12 start: the memory budget's release (C12 execution document, "Surfaces of the budget"); the word cut (T57): in a
// person's words, the way out kept. The resume after it draws no line, running nor done (T56, T58): the session's own
// running mark says it (derive.ts).
export const RELEASED_COPY = 'Paused to save memory · send to resume';
export const IDLE_RELEASED_COPY = 'Paused while idle · send to resume'; // E10: the supervisor's idle release (neutral: it also runs with MAWS open after an update)
// P5 O16 M3b (D58a): the end of an adopted engine whose re-initialize after the handover failed, resumed at once (the
// word cut, T59)
export const HANDOVER_REINIT_COPY = 'Resumed after the update';
// C12 end
// E1: `lostAskCount` of the lost were blocking `maws` asks, named questions; the rest stay approvals.
const lostCopy = (lostAttentionCount: number, lostAskCount: number) => {
  const approvals = lostAttentionCount - lostAskCount;
  return [approvals > 0 ? plural(approvals, 'approval') : null, lostAskCount > 0 ? plural(lostAskCount, 'question') : null].filter((part) => part !== null).join(' and ');
};
export const processExitCopy = (reason: string, lostAttentionCount: number, lostAskCount = 0) =>
  reason === 'budget' ? RELEASED_COPY /* C12 */ : reason === 'idle' ? IDLE_RELEASED_COPY /* E10 */ : `Session process exited (${reason})${lostAttentionCount > 0 ? ` · ${lostCopy(lostAttentionCount, lostAskCount)} lost` : ''}`;
export const bashHeader = (command: string) => `! ${command}`;
// UX wave U3b (O-18; Interfaces B and L): a slash command's output is a light line, `⎿` then the output, clipped at two
// lines until opened; one that stands with no bubble of its command names the command the engine ran first
export const COMMAND_LINE = { mark: '⎿', showMore: 'Show more', showLess: 'Show less' } as const;
export const commandLead = (run: { command: string }) => `/${run.command} · `;
// UX wave U3b (Interfaces §L): an answer's action row; a greyed Fork says U9's sentence (useForkUnavailable). The word
// cut (N119): Fork carries no sentence about how a fork works.
export const ANSWER_ACTIONS = { copy: 'Copy', fork: 'Fork from here' } as const;
// Mod client repair, U4: the menu a right-click in the transcript opens
export const TRANSCRIPT_MENU = {
  name: 'Transcript menu', copy: 'Copy', openLink: 'Open link', copyLink: 'Copy link', copyCode: 'Copy code', copyCommand: 'Copy command', copyPath: 'Copy path', copyMessage: 'Copy message', edit: 'Edit message', fork: ANSWER_ACTIONS.fork,
} as const;

// UX wave U3b (decision 16, Interfaces §L): while a session compacts, the row at the transcript's end, with the time so
// far in the turn line's format once it reaches a second ('' before), and the sidebar's hover card (the word cut, N117:
// the session is the place it is read in)
export const COMPACTING_SESSION = 'Compacting…';
export const compactingLine = (elapsed: string) => (elapsed === '' ? COMPACTING_SESSION : `${COMPACTING_SESSION} ${elapsed}`);
export const NOT_SENT = 'Not sent'; // a dropped user row: a steer the engine cancelled, or an idle prompt dropped before its init
// W1: a message sent while a turn runs, Claude Desktop's dimmed tail bubble with its caption until the engine takes it.
// A steer the engine took sits inside the turn at the step where it arrived, with no caption (the word cut, T42).
export const PENDING_CAPTION = { next: 'Sends at the next step', held: 'Sends when this turn ends' } as const;
// the word cut (T66): a `!` command that exited 0 draws no footer
export const bashFooter = (exitCode: number | null) => (exitCode === null || exitCode === 0 ? '' : `exit ${exitCode}`);

// ---------------------------------------------------------------------------------------------------------------------
// Cell detail and receipts

// A mermaid fence whose diagram mermaid rejected (MermaidFence.tsx).
export const DIAGRAM = { failed: 'Diagram could not be drawn' } as const;

// The word cut (T18): the three copy controls are glyphs, these words their names and tooltips; T19: the long command's
// toggle; T20: the session's own folder is not named
export const DETAIL = {
  copyCommand: 'Copy command',
  copyOutput: 'Copy output',
  copyAll: 'Copy all',
  showMore: 'Show more',
  showLess: 'Show less',
  openFullLog: 'Open full log',
  raw: 'Raw data',
  exit: (code: number) => `exit ${code}`,
  linesAbove: (lines: number) => `… ${plural(lines, 'line')} above`,
  allLines: (lines: number) => `Show all ${lines.toLocaleString('en-US')} lines`,
  lastLines: 'Show the last lines',
  cwd: 'cwd',
  input: 'Input',
  result: 'Result',
  noDiff: 'No diff recorded',
  omitted: (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB omitted`,
  linesOmitted: (lines: number) => `${plural(lines, 'line')} omitted`,
} as const;

/** A tool's field as words: "Team id" of `teamId` and `team_id`. */
export function fieldName(key: string): string {
  const words = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').trim().toLowerCase();
  return words === '' ? key : words[0]!.toUpperCase() + words.slice(1);
}

// A hook that got in the way (model/hooks.ts; Claude Desktop's words for the blocked prompt and the re-prompt). A reason
// is the hook's own first line, when it gave one.
const because = (reason: string | null) => (reason ? ` · ${reason}` : '');
// W13: the engine host's notice that a newer Claude Code sent what MAWS did not understand links to Settings › Engine, as
// does its notice that Claude Code is too old for the built-in mod (board ticket 1115)
export const ENGINE_NOTICE = { settings: 'Settings › Engine' } as const;

export const HOOK = {
  blockedPrompt: (reason: string | null) => `A hook blocked your prompt${because(reason)}`,
  editPrompt: 'Edit prompt',
  reprompted: (reason: string | null) => `Hook re-prompted Claude${because(reason)}`,
  blocked: (name: string, reason: string | null) => `Hook ${name} blocked this step${because(reason)}`,
  failed: (name: string, exitCode: number | null, reason: string | null) => `Hook ${name} failed${exitCode === null ? '' : ` · exit ${exitCode}`}${because(reason)}`,
  cancelled: (name: string) => `Hook ${name} was cancelled`,
} as const;

// R1: what a plugin says through the engine (charter D-9 as amended 2026-10-01), always under its name: a log line (the
// terminal's dim notice under the plugin's name), a toast and a pinned status line as MAWS shows them, and a load
// error or warning from the session's init.
export const PLUGIN = {
  log: (plugin: string, text: string) => `${plugin}: ${text}`,
  toast: (plugin: string, text: string) => `${plugin}: ${text}`,
  status: (plugin: string, text: string) => `${plugin} · ${text}`,
  loadError: (plugin: string, message: string) => `Plugin ${plugin} failed to load${because(message)}`,
  loadWarning: (plugin: string, message: string) => `Plugin ${plugin} warned while loading${because(message)}`,
} as const;

// A spilled result's loader (residue *Spilled results*).
export const sizeCopy = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`);
export const SPILL = {
  load: (bytes: number | null) => (bytes === null ? 'Load full result' : `Load full result (${sizeCopy(bytes)})`),
  loading: 'Loading the full result…', // the word cut (T26): a quiet spinner's name, in the Load button's place
  head: (shownBytes: number) => `Showing the first ${sizeCopy(shownBytes)}`,
  failed: (reason: string) => `Could not load the full result · ${reason}`,
  retry: 'Retry',
} as const;

// A transcript whose history could not be loaded (the store's failed hydration phase): the UX wave, U9 (O-11b), one line,
// its reason in the line's hover title, off the screen; and (O-39, A3) what a pane with nothing to draw says once its
// history read has been out for 300 ms.
export const HYDRATION = { failed: 'Couldn’t load this conversation', retry: 'Retry', loading: 'Loading…' /* the word cut (T111): a quiet spinner's name */ } as const;
// The long-transcript window: an older page that did not load (lane A's words, session/controls/lane-a.ts)
// RW5: a running launch's work before the first row drawn, whose content comes after the opening
export const EARLIER = { loading: 'Loading earlier work', failed: 'Earlier work didn’t load', retry: 'Retry' } as const;
// RW5: a result too large to have come with the rest: its head stands, and the rest is read once it is opened
/** What a call's opened detail says in a saved copy (RW5), which holds that it was made and not what was in it. */
/** Of a call that ran as the copy its row is drawn from was made. */
export const RAN_THEN = 'was running then';
export const LEFT_OUT = (machine: string): string => `Not saved on this Mac. It’s here once ${machine} answers.`;
/** The same in a far window (RW10): an answer has no room for it. */
export const LEFT_OUT_THERE = 'Too large to show here.';
export const LARGE = {
  head: (length: number) => `The beginning of ${sizeCopy(length)}`,
  loading: SPILL.loading,
  failed: 'Couldn’t load the full result',
  tooLarge: (length: number) => `The beginning of ${sizeCopy(length)}, too large to load whole`,
  notCopied: 'Couldn’t copy: the whole of it didn’t load',
  retry: SPILL.retry,
} as const;
export const OLDER = { failed: (reason: string) => `Older messages didn’t load: ${reason}`, retry: 'Retry' } as const;

// A jump to a message older than what is loaded (the store's `reach`): the pages back to it on their way, and how it ended
// when it did not land.
export const REACH = {
  loading: (progress: number | null) => `Finding the message${progress === null ? '…' : ` · ${Math.round(progress * 100)}%`}`, // the word cut (T114)
  missing: 'This message isn’t in this conversation any more.',
  failed: (reason: string) => `Earlier messages didn’t load: ${reason}`,
  stop: 'Cancel',
  retry: 'Retry',
  dismiss: 'Dismiss',
} as const;

// UX wave U3b, landing 2 (decisions 32 and 33, Interfaces §L): the session's find bar. A sibling of the in-app browser's
// bar's words (`BROWSER_COPY.find`), which the transcript does not import: the count is its numbers, with its words for a
// screen reader (the word cut, T454 and T455). The tooltips name the keys as the menu draws them; the five find and jump
// rows take no rebinding, so the chords are fixed. `widest` is what the count's slot is sized for, so the field keeps one
// width while a person types and while results arrive.
export const FIND = {
  label: 'Find in session…',
  results: (current: number, total: number) => `${current} / ${total}`,
  noResults: '0',
  resultsSpoken: (current: number, total: number) => `${current} of ${total} results`,
  noResultsSpoken: 'No results',
  searching: 'Searching…',
  widest: '999 / 999',
  previous: 'Previous match',
  previousTip: 'Previous match (⇧⌘G)',
  next: 'Next match',
  nextTip: 'Next match (⌘G)',
  close: 'Close',
  closeTip: 'Close (Esc)',
  earlier: 'Search earlier messages',
  searchingEarlier: 'Searching earlier messages…',
} as const;

export const RECEIPT = {
  heading: (files: number) => `${plural(files, 'file')} changed`,
  review: 'Review changes ↗',
  showMore: (n: number) => `Show ${n} more`,
  collapse: 'Collapse files',
  undo: 'Undo',
  reapply: 'Reapply',
  state: { applied: 'Changes applied', undoing: 'Undoing…', undone: 'Changes undone', reapplying: 'Reapplying…' },
  failed: (action: 'Undo' | 'Reapply', reason: string) => `${action} failed · ${reason}`,
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// E1 start: the `maws` server's rows and cells (E1 execution document, M3's decisions), and the question row's refusal

// The word cut (T93, T94, T97, T98): the count is the capsule's heading where the ask has no title; a cancelled capsule
// reads Cancelled, why its chip's tooltip (and its Copy); an answered capsule's top row opens its answers, described by
// `viewAnswers`.
export const ASK = {
  count: (n: number) => plural(n, 'question'),
  state: { pending: 'Waiting for you', asked: 'Asked, answer when ready', answered: 'Answered', cancelled: 'Cancelled', dismissed: 'Dismissed' /* UX wave U1b: answered, every answer skipped */ },
  why: { ended: 'The session ended', withdrawn: 'The turn was interrupted' /* the engine withdrew its call (`cancelReason: 'withdrawn'`) */ },
  open: 'Open',
  openBeside: 'Open beside', // UX wave U1b: the capsule's button while its form stands in the row
  viewAnswers: 'View answers', // the answered capsule's top row's description
  notAnswered: 'Not answered',
  decideForMe: 'Decide for me',
  buildDesignSystem: 'Build one with me', // P3-D: a design_system question answered `create`
} as const;

// The capsule's state word, the same in the capsule's chip and in Copy (scale-review C scalpel-1#2): a refused ask its
// error, every other its state's.
// UX wave U1b: an answered ask every one of whose answers was skipped was dismissed, and says so (its lines read Skipped).
type AskStateRow = { state: Exclude<keyof typeof ASK.state, 'dismissed'> | 'error'; error: string | null; cancelReason: string | null; answers?: readonly AskAnswer[] | null };
export function askStateCopy(row: AskStateRow): string {
  if (row.state === 'error') return row.error ?? '';
  if (row.state === 'answered' && row.answers != null && row.answers.length > 0 && row.answers.every((answer) => answer.status === 'skipped')) return ASK.state.dismissed;
  return ASK.state[row.state];
}
// Why a cancelled ask was cancelled (the word cut, T97): its interrupt, else its session's end; null for every other state.
export const askStateWhy = (row: AskStateRow): string | null => (row.state !== 'cancelled' ? null : row.cancelReason === 'withdrawn' ? ASK.why.withdrawn : ASK.why.ended);

/** A question's title as its ask's capsule shows it: the header, else the question. */
export const askQuestionTitle = (question: { header?: string; question: string }): string => question.header ?? question.question;

// One answer as the answered capsule's line reads it: the labels (and what was typed under Other), the text, the paths,
// `<name> (<directory>)` for a repository, a design system by its name or the build request (P3-D), or the two
// non-answers; then the user's note (P2-C3), whatever the status.
export function askAnswerCopy(answer: AskAnswer | undefined): string {
  if (answer === undefined) return ASK.notAnswered;
  const note = answer.note !== undefined ? `Note: ${answer.note}` : '';
  const join = (...parts: string[]) => parts.filter((part) => part !== '').join(' · ');
  if (answer.status === 'skipped') return join(QUESTION.skipped, note);
  if (answer.status === 'decide_for_me') return join(ASK.decideForMe, note);
  if (answer.create === true) return join(ASK.buildDesignSystem, note); // P3-D
  if (answer.designSystemId !== undefined) return join(answer.name ?? answer.designSystemId, note); // P3-D
  const values = answer.value === undefined ? [] : Array.isArray(answer.value) ? answer.value : [answer.value];
  const value = answer.name !== undefined ? `${answer.name} (${values.join(', ')})` : values.join(', ');
  return join(value, answer.otherText !== undefined ? `Other: ${answer.otherText}` : '', note);
}

const deliveredSubject = (files: readonly { name: string }[]) => (files.length === 1 ? files[0]!.name : plural(files.length, 'file'));
export const DELIVERY = {
  delivered: (files: readonly { name: string }[]) => `Delivered ${deliveredSubject(files)}`,
  delivering: (files: readonly { name: string }[]) => `Delivering ${deliveredSubject(files)}`,
  failed: (files: readonly { name: string }[]) => `Could not deliver ${deliveredSubject(files)}`,
  neverAnswered: (files: readonly { name: string }[]) => `Delivering ${deliveredSubject(files)} was never answered`, // E11
  openExternally: 'Open externally',
  reveal: 'Reveal in Finder',
  actionLabel: (action: string, name: string) => `${action}: ${name}`, // E11 (scale-review C scalpel-5#5): each file's button named for it
} as const;

// E11 (W-C): the delivery row's one line: its refusal, else Delivering until the files are recorded (or never answered
// when its turn closed first), else Delivered.
export function deliveryHeading(row: { files: readonly { name: string; id: string | null }[]; error: string | null; neverAnswered?: true }): string {
  if (row.error !== null) return DELIVERY.failed(row.files);
  if (row.neverAnswered) return DELIVERY.neverAnswered(row.files);
  return row.files.some((file) => file.id === null) ? DELIVERY.delivering(row.files) : DELIVERY.delivered(row.files);
}

// A `show_pane` cell's line: what opened (a panel tool's title, a file's name), or why nothing did.
export const PANE_CELL = {
  opening: (pane: string) => `Opening the ${pane} pane`,
  opened: (name: string) => `Opened ${name}`,
  failed: (error: string) => `Could not open pane: ${error}`,
} as const;

// A-17: the engine refused an AskUserQuestion call before any request reached the human (a preview that is not HTML).
export const questionRefused = (text: string) => `The engine refused this question: ${text}`;
// E1 end

// E7 start: the messages between sessions and agents, the Reply under an inbound one, and the `ListAgents` listing (E7
// execution document, Design §4 and §10). A composer's `mode` is `reply` under a message from another session and
// `message` from a listing row; the line under it walks the steer that asks the session to send it.
type PeerMode = 'reply' | 'message';
// Tool rows (spec 2026-12-23): how a session or a machine stands, in a word
export const STANDING = { working: 'working', needs: 'needs you', idle: 'idle', off: 'stopped', unknown: 'state unknown' } as const;
// What a listing row opens to (spec 2026-12-23, binding 6)
export const LISTING = {
  open: 'Open', openNamed: (name: string) => `Open ${name}`, message: 'Message', messageNamed: (name: string) => `Message ${name}`,
  newSession: 'New session here', newSessionOn: (machine: string) => `New session on ${machine}`,
  here: 'This Mac', hasProject: (project: string | null) => `${project ?? 'this project'} is here`,
  sessions: (working: number, open: number) => `${plural(working, 'session')} working, ${open} open`,
  offline: 'Offline', offlineSince: (when: string) => `Offline since ${when}`, retired: 'no longer in use',
  listed: (when: string, today: boolean, live: boolean) => `Listed ${today ? 'at ' : ''}${when}.${live ? ' The marks of sessions this app knows are live.' : ''}`,
  more: (n: number) => `${n} more`, fewer: 'Show fewer',
  kept: (branch: string | null) => (branch === null ? 'Its work is kept.' : `Its work is kept on ${branch}.`), notKept: 'Its folder was removed.',
} as const;
// Whether a message got there, said only where it did not or cannot be told; how far one came is `@shared/sessions/fate`'s
// to word, and `unsure` is of a session's start
export const MESSAGE = {
  sending: 'sending', failed: 'not delivered', notStarted: 'not started', unsure: 'not confirmed', sentLater: 'sent later', startedLater: 'started later', unanswered: 'the call was never answered',
  openNamed: (name: string) => `Open ${name}`, open: 'Show the whole message', both: 'both working', all: 'all working',
  later: (minutes: number) => (minutes < 60 ? `${minutes} min later` : `${Math.floor(minutes / 60)} h later`),
} as const;

export const peerMessageCopy = {
  inbound: (sender: string, preview: string) => messageLine(peerMessageCopy.who(sender), preview),
  outbound: (recipient: string, preview: string) => messageLine(peerMessageCopy.who(recipient), preview),
  report: (title: string | null, firstLine: string) => `${MESSAGE_LINE.report} ${messageLine(title ?? 'agent', firstLine)}`, // a subagent's hand-back; the report opens under it
  who: (name: string) => name,
  result: { pending: 'Sending', sent: 'Sent', failed: 'Not sent', unanswered: 'Never answered' /* E11 */ } as const, // an outbound send's state
  reply: 'Reply',
  send: 'Send',
  // the word cut (T76): the box's accessible name, no longer drawn over it; its placeholder names the session it goes through
  label: (mode: PeerMode, session: string) => (mode === 'reply' ? `Reply via ${session}` : `Message via ${session}`),
  placeholder: (mode: PeerMode, name: string, session: string) => (mode === 'reply' ? `Reply to ${name}, via ${session}…` : `Message ${name}, via ${session}…`),
  disabled: {
    notRunningHere: (mode: PeerMode) => (mode === 'reply' ? 'Replying needs the session running here' : 'Messaging needs the session running here'),
    pending: (mode: PeerMode) => (mode === 'reply' ? 'Waiting for the last reply' : 'Waiting for the last message'),
  },
  // the word cut (T79): the line over the box is the state (with its time while asked); why it waits and how it was sent
  // are its tooltip; a failure keeps its words
  line: { sending: (elapsed: string) => (elapsed === '' ? 'Sending' : `Sending · ${elapsed}`), sent: 'Sent', sentReworded: 'Sent, reworded' },
  asked: (mode: PeerMode, session: string) => `Asked ${session} to ${mode === 'reply' ? 'reply' : 'send it'}`,
  askedTurnOpen: (mode: PeerMode, session: string) => `Asked ${session} to ${mode === 'reply' ? 'reply' : 'send it'} · ${session} sends it at its next tool boundary or when this turn ends`,
  askedLongWait: (mode: PeerMode, session: string) =>
    `Asked ${session} to ${mode === 'reply' ? 'reply' : 'send it'} · ${session} is inside a long tool call; it sends it when that call returns or this turn ends`,
  // `tool`: the one that sends to the address (`sendingTool`)
  forwarded: (mode: PeerMode, session: string, tool: string) => (mode === 'reply' ? `${session} is replying with ${tool}` : `${session} is sending it with ${tool}`),
  sent: (mode: PeerMode, session: string, tool: string) => (mode === 'reply' ? `${session} replied with ${tool}` : `${session} sent it with ${tool}`),
  // E11 W-D: the session's send to the address carried other words than the owner's
  sentReworded: (mode: PeerMode, session: string, tool: string) => `${peerMessageCopy.sent(mode, session, tool)}, in its own words`,
  // RW10 G7: nothing says that the session was given it: only the call is told of
  called: (_mode: PeerMode, session: string, tool: string) => `${session} called ${tool}`,
  calledReworded: (mode: PeerMode, session: string, tool: string) => `${peerMessageCopy.called(mode, session, tool)}, in its own words`,
  // RW10 G7: less than sent is known of it. The line says what waits on the person: why it is held, and what another send risks
  recorded: ({ step, machine, why }: { step: FateStep; machine: string | null; why: string | null }): { line: string; why: string | null } => {
    const words = fateWords({ step }, machine);
    const reason = why ?? words.why;
    const said = capitalise(words.text);
    if (step !== 'held' && step !== 'unknown') return { line: said, why: [reason, words.twice].filter((part) => part !== null).join('; ') || null };
    return { line: [reason === null ? said : `${said}: ${reason}`, ...(words.twice === null ? [] : [words.twice])].join('; '), why: null };
  },
  failed: (mode: PeerMode, message: string) => `${mode === 'reply' ? 'Reply' : 'Message'} failed: ${message}`,
} as const;

// The word cut (T81, T82, T85): a read listing folds to one counted line; it draws no self line
export const agentListCopy = {
  pending: 'Listing agents…',
  neverAnswered: 'Listing the agents was never answered', // E11
  listed: (agents: number) => `Listed ${plural(agents, 'agent')}`,
  section: (title: string, count: number) => `${title} · ${count}`,
  message: 'Message',
  messageLabel: (name: string) => `Message ${name}`,
  serialized: (subagents: number, teammates: number, peers: number) => `Agents: ${plural(subagents, 'subagent')}, ${plural(teammates, 'teammate')}, ${plural(peers, 'peer session')}`,
} as const;
// E7 end

// ---------------------------------------------------------------------------------------------------------------------
// E2 start: the artifact tools' row and cells (E2 execution document, Design §9). A row names the artifact by its title,
// else by the id the agent gave it.

export const ARTIFACT = {
  created: (name: string, version: number | null) => (version === null ? `Artifact ${name}` : `Artifact ${name} · v${version}`),
  updated: (name: string, version: number | null) => (version === null ? `Updated artifact ${name}` : `Updated artifact ${name} · v${version}`),
  registering: (name: string) => `Registering artifact ${name}…`,
  neverAnswered: (name: string) => `Registering artifact ${name} was never answered`, // E11
  failed: (name: string, error: string) => `Could not register artifact ${name}: ${error}`,
  open: 'Open', // the word cut (T103): the description of the artifact's name, which is the press
  // UX wave U10b (M5, §C.4): an agent's delete
  deleting: (title: string) => `Deleting ${title}…`, deleted: (title: string) => `Deleted ${title}`, restored: (title: string) => `Restored ${title}`,
  neverAnsweredDelete: (title: string) => `No answer to deleting ${title}`, // E11 (fix wave 1): its turn closed first; the word cut (N122): in a person's words
  couldNotDelete: (title: string, reason: string) => `Could not delete ${title}: ${reason}`, undo: 'Undo', notRestored: (sentence: string) => `Not restored: ${sentence}`,
} as const;

// UX wave U10b (M5, §C.4; R2, R3): the reason a refused delete's row gives the person, by the refusal's `why`. The agent's
// sentence names the tool and "the user"; the row never does. A `why` this table lacks (a newer machine's) is drawn as
// the refusal reader leaves the agent's sentence.
// The word cut (N123): the way out kept, its "if you no longer need it" cut.
const DELETE_REASONS: Readonly<Record<string, string>> = {
  byUser: 'you made it. Delete it from the Library.',
  edited: 'you have edited it. Delete it from the Library.',
  otherSession: 'another session made it. Delete it from the Library.',
  unknown: 'MAWS cannot tell that only agents have written to it. Delete it from the Library.',
  designSystemInUse: 'it still styles other artifacts. Move them to another design system first.',
};

// The host's refusal is written for the model: the tool's own prefix and, last, which tool to call instead (P3-A: or the
// refusal's machine-readable JSON). The human reads the reason alone, as the artifact cells show theirs.
const refusalForHuman = (error: string) =>
  error
    .replace(/^artifact_(create|update|publish|delete): /, '') // UX wave U10b: the delete's prefix too
    .replace(/ \{"reason":.*\}$/, '')
    .replace(/; use artifact_(create|update|publish)$/, '');

// The row's one line: its refusal, else Registering until the result is in (never answered when its turn closed first,
// E11), else the version it registered (without a version when the result named none).
// UX wave U10b (M5, §C.4): a delete's heading is "Deleting <title>…" until its answer, then "Deleted <title>", or its refusal
// in the person's words (never answered, E11, when its turn closed first). Whether the artifact is live again ("Restored <title>") is read by the row's view, not here.
export function artifactHeading(row: { action: 'create' | 'update' | 'delete'; artifactId: string; title: string | null; version: number | null; error: string | null; answered: boolean; neverAnswered?: true; why?: string }): string {
  const name = row.title ?? row.artifactId;
  if (row.action === 'delete') {
    if (row.error !== null) return ARTIFACT.couldNotDelete(name, (row.why !== undefined ? DELETE_REASONS[row.why] : undefined) ?? refusalForHuman(row.error));
    if (row.neverAnswered) return ARTIFACT.neverAnsweredDelete(name);
    return row.answered ? ARTIFACT.deleted(name) : ARTIFACT.deleting(name);
  }
  if (row.error !== null) return ARTIFACT.failed(name, refusalForHuman(row.error));
  if (row.neverAnswered) return ARTIFACT.neverAnswered(name);
  if (row.version === null && !row.answered) return ARTIFACT.registering(name);
  return (row.action === 'create' ? ARTIFACT.created : ARTIFACT.updated)(name, row.version);
}

// UX wave U2 (l6-artifacts-12; the U2a document, Interfaces §D, Reported 4, 5 and 11): an artifact call names what it
// did to which artifact, the artifact by the title a result in the loaded transcript gave it, else by the id or handle
// the call gave, between these marks. A failed call reads `Could not …`; why it failed is the row's reason, after it.
export const ARTIFACT_TITLE = (title: string) => `‹${title}›`;

export interface ArtifactCallWords { done: (subject: string, input: Record<string, unknown>) => string; running: (subject: string) => string; failed: (subject: string) => string }
const artifactWords = (done: string, running: string, failed: string): ArtifactCallWords => ({
  done: (subject) => `${done} ${subject}`, running: (subject) => `${running} ${subject}`, failed: (subject) => `Could not ${failed} ${subject}`,
});

// The other plain calls, by tool; the subject is the artifact's title in its marks, the kind a description names, or
// none
const ARTIFACT_CALL_WORDS = {
  artifact_read: artifactWords('Read', 'Reading', 'read'),
  artifact_edit: artifactWords('Edited', 'Editing', 'edit'),
  artifact_comments: artifactWords('Listed comments on', 'Listing comments on', 'list comments on'),
  artifact_reply: artifactWords('Replied on', 'Replying on', 'reply on'),
  artifact_resolve: {
    done: (subject, input) => `${input.reopen === true ? 'Reopened' : 'Resolved'} a comment on ${subject}`,
    running: (subject) => `Resolving a comment on ${subject}`, failed: (subject) => `Could not resolve a comment on ${subject}`,
  },
  artifact_export: artifactWords('Exported', 'Exporting', 'export'),
  artifact_upload_asset: artifactWords('Uploaded an asset to', 'Uploading an asset to', 'upload an asset to'),
  artifact_list_assets: artifactWords('Listed assets of', 'Listing assets of', 'list assets of'),
  artifact_dataset: artifactWords('Bound a dataset to', 'Binding a dataset to', 'bind a dataset to'),
  artifact_describe_type: { done: (kind) => `Described the ${kind} kind`, running: (kind) => `Describing the ${kind} kind`, failed: (kind) => `Could not describe the ${kind} kind` },
  artifact_search: { done: () => 'Searched artifacts', running: () => 'Searching artifacts', failed: () => 'Could not search artifacts' },
} satisfies Record<string, ArtifactCallWords>;

export const ARTIFACT_CELL = {
  listing: 'Listing artifacts',
  listed: (n: number | null) => (n === null ? 'Listed artifacts' : n === 0 ? 'Listed no artifacts' : `Listed ${plural(n, 'artifact')}`),
  listFailed: 'Could not list artifacts', // UX wave U2: the reason is the row's
  screenshotting: (id: string) => `Taking a screenshot of ${id}`,
  screenshot: (shot: { title: string } | null, id: string) => `Screenshot of ${shot === null ? id : shot.title}`, // the word cut (T17): no version, no size
  screenshotFailed: (title: string) => `Could not screenshot ${title}`, // UX wave U2: the artifact's title in its marks; the reason is the row's
  calls: ARTIFACT_CALL_WORDS, // UX wave U2
} as const;
// E2 end

// ---------------------------------------------------------------------------------------------------------------------
// E4c start: the browser tools' row (E4c execution document, Design §10). One line naming what the agent did to which
// page or element: past tense once done ("Clicked button "Submit""), the present while it runs or when the turn
// stopped it ("Clicking e12"), "Could not …" with the reason under it on a refusal. An element is named by its role and
// name when the result or the locator carries them, else by its ref or css; a page by its host. A fill never shows what
// it typed.

// One action's phrase in its three tenses: done, running (also a cancelled row's), and the infinitive "Could not" takes.
interface BrowserPhrase {
  done: string;
  running: string;
  base: string;
}
const phrase = (done: string, running: string, base: string): BrowserPhrase => ({ done, running, base });

const ELEMENT_MAX = 60;
const cut = (text: string) => (text.length > ELEMENT_MAX ? `${text.slice(0, ELEMENT_MAX - 1)}…` : text);

interface BrowserActionFacts {
  tool: string;
  action: string;
  target: string | null;
  targetRole: string | null;
  targetName: string | null;
  value: string | null;
  url: string | null;
  chars: number | null;
  truncated: boolean;
  tabCount: number | null;
  detail: string | null;
}

// The element an act or a targeted screenshot aimed at: `button "Submit"`, else the ref or the css as given.
function elementOf(row: BrowserActionFacts): string {
  if (row.targetRole !== null || row.targetName !== null) {
    return cut([row.targetRole, row.targetName !== null ? `"${row.targetName}"` : null].filter((part) => part !== null).join(' '));
  }
  return row.target === null ? 'the element' : cut(row.target);
}

// A page by its host; null for one with none (about:blank, data:, file:), so a heading reads without it. A string that
// is not a URL is shown as given, cut as an element is.
function pageHost(page: string): string | null {
  try {
    return new URL(page).host || null;
  } catch {
    return page === '' ? null : cut(page);
  }
}

function browserPhrase(row: BrowserActionFacts): BrowserPhrase {
  const page = row.url ?? (row.action === 'open' || row.action === 'url' ? row.target : null);
  const host = page === null ? null : pageHost(page);
  const on = host === null ? '' : ` ${host}`;
  const somePage = ` ${host ?? 'a page'}`;
  const el = elementOf(row);
  switch (`${row.tool}:${row.action}`) {
    case 'browser_tabs:open': return phrase(`Opened${somePage}`, `Opening${somePage}`, `open${somePage}`);
    case 'browser_tabs:close': return phrase('Closed tab', 'Closing tab', 'close the tab');
    case 'browser_tabs:select': return phrase(`Selected tab${on}`, 'Selecting tab', 'select the tab');
    case 'browser_tabs:list': return phrase(row.tabCount === null ? 'Listed tabs' : `Listed ${plural(row.tabCount, 'tab')}`, 'Listing tabs', 'list tabs');
    case 'browser_navigate:url': return phrase(`Navigated to${somePage}`, `Navigating to${somePage}`, `navigate to${somePage}`);
    case 'browser_navigate:back': return phrase('Went back', 'Going back', 'go back');
    case 'browser_navigate:forward': return phrase('Went forward', 'Going forward', 'go forward');
    case 'browser_navigate:reload': return phrase(`Reloaded ${host ?? 'the page'}`, 'Reloading', 'reload');
    case 'browser_snapshot:snapshot': {
      const of = [row.target === null ? null : cut(row.target), host].filter((part) => part !== null).join(' on ');
      const kept = row.truncated && row.detail !== null ? `${row.detail.length.toLocaleString('en-US')} of ` : '';
      const size = row.chars === null ? '' : ` (${kept}${row.chars.toLocaleString('en-US')} chars)`;
      return phrase(`Snapshot${of === '' ? '' : ` of ${of}`}${size}`, 'Taking a snapshot', 'take a snapshot');
    }
    case 'browser_act:click': return phrase(`Clicked ${el}`, `Clicking ${el}`, `click ${el}`);
    case 'browser_act:fill': return phrase(`Filled ${el}`, `Filling ${el}`, `fill ${el}`);
    case 'browser_act:select': {
      const option = row.value === null ? 'an option' : `"${cut(row.value)}"`;
      return phrase(`Selected ${option} in ${el}`, `Selecting ${option} in ${el}`, `select ${option} in ${el}`);
    }
    case 'browser_act:check':
      return row.value === 'false' ? phrase(`Unchecked ${el}`, `Unchecking ${el}`, `uncheck ${el}`) : phrase(`Checked ${el}`, `Checking ${el}`, `check ${el}`);
    case 'browser_act:press': {
      const key = row.value === null ? 'a key' : cut(row.value);
      return phrase(`Pressed ${key}`, `Pressing ${key}`, `press ${key}`);
    }
    case 'browser_act:hover': return phrase(`Hovered over ${el}`, `Hovering over ${el}`, `hover over ${el}`);
    case 'browser_act:scroll':
      return row.value === null ? phrase(`Scrolled ${el} into view`, `Scrolling ${el} into view`, `scroll ${el} into view`) : phrase(`Scrolled ${el} by ${row.value} px`, `Scrolling ${el} by ${row.value} px`, `scroll ${el} by ${row.value} px`);
    case 'browser_eval:eval': return phrase('Evaluated an expression', 'Evaluating an expression', 'evaluate an expression');
    case 'browser_screenshot:screenshot': {
      const of = row.target === 'page' || row.target === 'fullPage' ? on : ` ${el}`;
      return phrase(`${row.target === 'fullPage' ? 'Full-page screenshot' : 'Screenshot'}${of === '' ? '' : ` of${of}`}`, 'Taking a screenshot', 'take a screenshot');
    }
    default: { // arguments the host refused: what the call was, by its tool
      const noun = `browser ${row.tool.replace(/^browser_/, '')}`;
      return phrase(capitalise(noun), capitalise(noun), `run ${noun}`);
    }
  }
}

export const BROWSER_ACTION = {
  failed: (base: string) => `Could not ${base}`,
  cancelled: 'Cancelled', // the word cut (T107)
  waited: (reason: 'human' | 'cover', ms: number) => (reason === 'human' ? `waited ${took(ms)} for you` : `waited ${took(ms)} under a sheet`),
  openTab: 'Open tab',
  open: 'Open',
  show: (tool: string) => (tool === 'browser_eval' ? 'Show value' : 'Show snapshot'),
  hide: (tool: string) => (tool === 'browser_eval' ? 'Hide value' : 'Hide snapshot'),
} as const;

// How long an action took: browser actions are often under a second, which `duration` would round to 0s.
export function took(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 10_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`;
  return duration(ms);
}

// The row's one line, by its state.
export function browserActionHeading(row: BrowserActionFacts & { state: 'running' | 'done' | 'error' | 'cancelled' }): string {
  const words = browserPhrase(row);
  switch (row.state) {
    case 'done': return words.done;
    case 'running':
    case 'cancelled': return words.running;
    case 'error': return BROWSER_ACTION.failed(words.base);
  }
}

// A refusal as the person reads it: without the tool's name, which the model's text opens with.
export const browserActionError = (error: string) => capitalise(error.replace(/^browser_[a-z]+: /, ''));
// E4c end

// E13 start: what an agent did in the in-app browser through cua (the in-app browser spec of 2026-10-08, "Action rows"),
// one line per activity in the browser action row's words. A page is named by its host (an address that is not http(s)
// as given, cut); a click by the node's tag and text main read ("button Submit"), else its point; typing by its count
// only (the text never reaches the window); a dialog by its text, folded onto one line, and how it was answered.
function activityPage(url: string): string {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '') return parsed.host;
  } catch {
    // not a URL: shown as given
  }
  return cut(url);
}

const blankPage = (url: string) => url === '' || url === 'about:blank';

export function browserActivityLine(activity: BrowserActivity): string {
  switch (activity.kind) {
    case 'navigated': return activity.url === '' ? 'Navigated to a page' : `Navigated to ${activityPage(activity.url)}`;
    case 'clicked': return activity.label === null || activity.label.trim() === '' ? `Clicked at ${Math.round(activity.x)}, ${Math.round(activity.y)}` : `Clicked ${cut(activity.label)}`;
    case 'typed': return `Typed ${plural(activity.chars, 'character')}`;
    case 'key': return `Pressed ${activity.key}`;
    case 'screenshot': return 'Screenshot';
    case 'download': {
      const name = cut(activity.filename);
      return activity.state === 'complete' ? `Downloaded ${name}` : activity.state === 'interrupted' ? `Download failed: ${name}` : `Download cancelled: ${name}`;
    }
    case 'dialog': {
      const text = cut(activity.excerpt.replace(/\s+/g, ' ').trim());
      const named = `${activity.type === 'alert' ? 'Alert' : 'Confirm'}${text === '' ? '' : ` "${text}"`}`;
      const answer = activity.answered === 'default' ? 'answered by default after 30 s' : activity.type === 'alert' ? 'closed' : activity.answered;
      return `${named} ${answer}`;
    }
    case 'tabOpened': return blankPage(activity.url) ? 'Opened a tab' : `Opened a tab at ${activityPage(activity.url)}`;
    case 'tabClosed': return blankPage(activity.url) ? 'Closed a tab' : `Closed the tab at ${activityPage(activity.url)}`;
  }
}
// E13 end

// The description of an agent's call, in the past once it is done (inflect.ts)
export function descriptionLabel(description: string, status: string): string {
  const text = description.trim().split(/\r?\n/, 1)[0]!;
  return status === 'running' ? doing(text) : status === 'done' ? past(text) : text;
}
