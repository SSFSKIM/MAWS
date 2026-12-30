// The lines a listing of sessions and agents is made of (doperpowers sminos: `row_cells`, `tree_lines`): cells padded to
// columns that move with their content, so a row is read by what its cells hold, never by where they stand. Pure.
import { parseAddress } from './address';

export type ListedState = 'working' | 'needs' | 'idle' | 'stopped' | 'unknown';

export interface ListedSession {
  address: string; // one MessageAgent accepts; '' for a session none reaches (ended, or no member of a project)
  name: string;
  id: string | null;
  project: string | null;
  state: ListedState;
  doing: string | null; // what it says it is doing now, else what it is in charge of
  machine: string | null;
  place: string | null; // branch or worktree
  model: string | null;
  age: string | null; // since its last activity, as written: `3m`
  held: string | null; // why a message to it waits: a stopped session its machine does not wake
  made: string | null; // from its own summary, which only the one-session and search layouts print
  next: string | null;
}

export interface ListedAgent {
  id: string;
  name: string | null; // the engine's name for it, beside its id
  type: string | null;
  model: string | null;
  task: string | null;
  state: 'running' | 'waiting' | 'done' | 'unknown';
  doing: string | null; // its activity; for one that did not end well, or stalled, that word first
  time: string | null; // how long in this state, or `3m ago` for one that ended
}

const STATES: Record<string, ListedState> = {
  busy: 'working', waiting: 'needs', idle: 'idle', stopped: 'stopped', gone: 'stopped', vacant: 'stopped', retired: 'stopped', '?': 'unknown',
};
const MODEL = /^(?:claude|opus|sonnet|haiku|fable)\b/;
const EFFORT = /^(?:minimal|low|medium|high|xhigh|max)$/;
const LABEL = /^(@"[^"]*"|@\S+|[^@].*?)(?: \[([0-9a-f]{4,8})\])?(?: \((.+)\))?$/;
const AGENT_LABEL = /^([A-Za-z0-9_-]{6,64})(?: \((.+)\))?$/;
const AGENT_STATE = /^(running|waiting on background|stalled|orphaned|completed|failed|stopped)(?: (\d+[smhd]))?( ago| \((?:engine|disk)\))(?: · (.*))?$/;
const AGE = / \(\d+[smhd]\)$/;

export const stateOf = (word: string | undefined): ListedState => STATES[word ?? ''] ?? 'unknown';

export function session(known: Partial<ListedSession>): ListedSession {
  return { address: '', name: '', id: null, project: null, state: 'unknown', doing: null, machine: null, place: null, model: null, age: null, held: null, made: null, next: null, ...known };
}

const cellsOf = (line: string) => line.trim().split(/ {2,}/);

/** A row of sessions; `heading` is the project named above it, null in a flat list, whose rows name their own. */
export function sessionRow(line: string, heading: string | null): ListedSession | null {
  const cells = cellsOf(line);
  const at = cells.findIndex((cell, index) => index > 0 && Object.hasOwn(STATES, cell) && /^(?:on |@)\S/.test(cells[index + 1] ?? ''));
  if (at < 1) return null;
  const label = LABEL.exec(cells.slice(0, Math.max(1, at - 1)).join('  '));
  if (!label) return null;
  const from = cells.findIndex((cell, index) => index > at + 1 && /^(?:works on: |· )/.test(cell));
  const columns = cells.slice(at + 2, from < 0 ? undefined : from);
  const project = columns.length > 1 ? columns[0]! : heading ?? columns[0] ?? null;
  const where = columns.length > 1 ? columns[1]! : heading === null ? '' : columns[0] ?? '';
  const details = from < 0 ? [] : cells.slice(from).join('  ').split('  · ');
  const detail = (opens: string) => details.map((text) => text.replace(/^· /, '')).find((text) => text.startsWith(opens))?.slice(opens.length).trim() || null;
  const kind = at > 1 ? cells[at - 1]! : '';
  const said = label[1]!;
  const known = parseAddress(said.startsWith('@') ? said : '');
  const unreachable = label[3]?.startsWith('no address') === true;
  const id = label[2] ?? known.id;
  return session({
    address: unreachable ? '' : said.startsWith('@') ? said : label[2] ? `@${label[2]}` : '',
    name: known.name ?? (said.startsWith('@') ? label[3] ?? known.id ?? said : said),
    id, project, state: stateOf(cells[at]),
    doing: detail('now: ') ?? (detail('works on: ')?.replace(AGE, '') || null),
    machine: cells[at + 1]!.replace(/^(?:on |@)/, ''),
    place: where.includes('@') ? where.slice(where.indexOf('@') + 1) : null,
    model: MODEL.test(kind) ? kind : null,
    age: detail('active '),
    held: detail('not woken: ') ?? detail('released for memory: '),
  });
}

/** A live session that is no member of a project (`other live sessions`): sminos gives it no address. */
export function strangerRow(line: string): ListedSession | null {
  const cells = cellsOf(line);
  const label = LABEL.exec(cells[0]!);
  return label?.[2] && cells.length >= 3 ? session({ name: label[1]!, id: label[2], state: stateOf(cells[2]) }) : null;
}

export function agentRow(line: string): ListedAgent | null {
  const cells = cellsOf(line);
  const label = AGENT_LABEL.exec(cells[0]!);
  const at = cells.findLastIndex((cell, index) => index > 0 && AGENT_STATE.test(cell));
  if (!label || at < 1) return null;
  const [, word, long, source, activity] = AGENT_STATE.exec(cells[at]!)!;
  const type = at > 1 ? /^(.*?)(?: \((.+)\))?$/.exec(cells[1]!) : null;
  const model = type?.[2]?.split(', ')[0];
  const plainWord = word === 'running' || word === 'waiting on background' || word === 'completed';
  return {
    id: label[1]!, name: label[2] ?? null, type: type?.[1] || null, model: model && !EFFORT.test(model) ? model : null,
    task: cells.slice(2, at).join('  ') || null,
    state: word === 'running' ? 'running' : word === 'waiting on background' ? 'waiting' : word === 'stalled' || word === 'orphaned' ? 'unknown' : 'done',
    doing: [plainWord ? null : word, activity].filter(Boolean).join(' · ') || null,
    time: long ? long + (source === ' ago' ? source : '') : null,
  };
}
