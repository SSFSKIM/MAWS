// An item about a connector, done here (RW10 G11, P3; ./apply.ts has the plugins' and calls this one). Claude Code takes an
// entry whole on standard input and changes none, so one that is there is taken away and given anew, and given back as it
// was where Claude Code doesn't take the new one. What it says is read for the reason alone: it can quote a key.
import { homedir } from 'node:os';
import type { End, WhyRefused } from '@shared/customized/act';
import { connectorWord, sameName, sameServer, type ConnectorItem, type Visit } from '@shared/customized/act-connectors';
import { marksUnder } from '@shared/customized/marks';
import { hostOf } from '@shared/customized/plain';
import type { PluginsOutcome } from '@shared/ipc/schema/plugins';
import { ADD_JSON_STDIN_VERSION, mcpEntryJson, type McpEntry, type McpPair } from '@shared/plugins/cli';
import type { BinaryCheck } from '../binary-info';
import { compareVersions } from '../engine-compat';
import { pluginsEnvironment, type PreRunCheck } from '../plugins/runner';
import { login as startLogin, type Login } from './login';
import { lookAtConnectors, type ConnectorNow, type LookDeps } from './look';

type Failed = Extract<PluginsOutcome, { ok: false }>;

export interface ConnectorDeps extends Pick<LookDeps, 'captureEnv' | 'platform'> {
  /** One run of `claude mcp` in the runner's queue: `json` is given on standard input; null: `name` is taken away. */
  mcp(name: string, json: string | null, cwd: string, binary: string, check: PreRunCheck, ref: (opId: string) => void): Promise<PluginsOutcome>;
  login?: typeof startLogin; // tests
}
/** The item at work, as its keeper has it. */
export interface AtWork {
  stopped(): boolean;
  /** What can be ended now; null: nothing. */
  ref(opId: string | null): void;
  signIn(login: Login | null): void;
  halted: Failed;
  endOf(failed: Failed): End;
}
const refused = (why: WhyRefused): End => ({ is: 'refused', why });

/** A path below the asker's home as the one below this one's. Not in an address, in no header, and in nothing that was typed for this machine (`literal`). */
export function movedHome(entry: McpEntry, from: string | undefined, to: string, literal: readonly string[] = []): McpEntry {
  if (from === undefined || entry.type !== 'stdio') return entry;
  const path = new RegExp(`(?<![\\w.%~/-])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/:;"'\\s,)])`, 'g');
  const move = (value: string): string => (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : value.replace(path, () => to));
  return { ...entry, command: move(entry.command), args: entry.args.map(move), env: entry.env.map(({ name, value }) => ({ name, value: literal.includes(name) ? value : move(value) })) };
}
const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const joined = (was: unknown, pairs: readonly McpPair[], field: 'header' | 'variable'): Record<string, unknown> =>
  Object.fromEntries([...Object.entries(asRecord(was)).filter(([name]) => !pairs.some((each) => sameName(field, each.name, name))), ...pairs.map(({ name, value }) => [name, value] as const)]);
/** Whether what is set for `now` may stay in `goal`: it leads to the same place, or is the same line. */
const samePlace = (now: Record<string, unknown>, goal: McpEntry): boolean =>
  goal.type === 'stdio' ? now.command === goal.command && JSON.stringify(now.args ?? []) === JSON.stringify(goal.args)
    : typeof now.url === 'string' && URL.canParse(now.url) && sameServer(goal.url, { host: hostOf(now.url), protocol: new URL(now.url).protocol });

/** The entry an item comes to, whole; null: something it was to keep isn't there, or is another place's. */
function goalOf(item: Extract<ConnectorItem, { do: 'connector-add' | 'connector-put' | 'connector-set' }>, now: ConnectorNow): Record<string, unknown> | null {
  if (item.do === 'connector-set') {
    if (now.entry === null) return null;
    if (typeof now.entry.command !== 'string') return { ...now.entry, headers: joined(now.entry.headers, item.values, 'header') };
    const moved = movedHome({ type: 'stdio', command: now.entry.command, args: [], env: item.values }, item.home, now.home, item.literal) as Extract<McpEntry, { type: 'stdio' }>;
    return { ...now.entry, env: joined(now.entry.env, moved.env, 'variable') };
  }
  const entry = movedHome(item.entry as McpEntry, item.home, now.home, item.literal);
  const goal = JSON.parse(mcpEntryJson(entry)) as Record<string, unknown>;
  const keep = item.do === 'connector-put' ? (item.keep ?? []) : [];
  if (keep.length === 0) return goal;
  const field = entry.type === 'stdio' ? 'env' : 'headers';
  const theirs = asRecord(now.entry?.[field]);
  if (now.entry === null || !samePlace(now.entry, entry) || keep.some((name) => typeof theirs[name] !== 'string')) return null;
  return { ...goal, [field]: joined(Object.fromEntries(keep.map((name) => [name, theirs[name]])), entry.type === 'stdio' ? entry.env : entry.headers, entry.type === 'stdio' ? 'variable' : 'header') };
}

export async function doConnector({ key, folder }: { key: string; folder: string }, item: ConnectorItem, { path, version }: BinaryCheck, work: AtWork, deps: ConnectorDeps): Promise<End> {
  const mark = marksUnder(key);
  const look = async (): Promise<ConnectorNow> => (await lookAtConnectors(key, [item.id], deps)).get(item.id)!;
  const word = (row: ConnectorNow['row']): string => connectorWord(mark, row);
  const first = await look();
  const { cwd } = first;
  if (first.folder !== folder) return { is: 'changed' };
  if (item.do === 'connector-remove' && first.row === undefined) return { is: 'already' };

  if (item.do === 'connector-signin') {
    if (word(first.row) !== item.was) return { is: 'changed' };
    const env = await deps.captureEnv();
    if (work.stopped()) return { is: 'stopped' };
    const login = (deps.login ?? startLogin)({ name: item.id, binary: path, cwd, env: pluginsEnvironment({ ...env, HOME: env.HOME || homedir() }), ...(deps.platform !== undefined && { platform: deps.platform }) });
    work.signIn(login);
    try {
      return await login.end;
    } finally {
      work.signIn(null);
    }
  }

  const goal = item.do === 'connector-remove' ? null : goalOf(item, first);
  if (goal !== null && first.row !== undefined && word(first.row) === word(first.rowOf(goal))) return { is: 'already' };
  if (word(first.row) !== item.was || (goal === null && item.do !== 'connector-remove')) return { is: 'changed' };
  if (goal !== null && version !== null && (compareVersions(version, ADD_JSON_STDIN_VERSION) ?? 0) < 0) return refused('old-claude'); // before anything is taken away

  const now = async (): Promise<string> => word((await look()).row);
  /** Null: it did it. `be`: what it must be right before. */
  let begun = false; // Claude Code was started for the last run
  const run = async (json: string | null, be: string, stoppable = true): Promise<End | null> => {
    begun = false;
    if (stoppable && work.stopped()) return { is: 'stopped' };
    let halted: End | null = null;
    const outcome = await deps.mcp(item.id, json, cwd, path, async () => {
      const at = await look();
      halted = at.folder === folder && word(at.row) === be ? null : { is: 'changed' };
      begun = halted === null;
      return begun ? null : work.halted;
    }, (opId) => { if (stoppable) work.ref(opId); });
    work.ref(null);
    return halted ?? (outcome.ok ? null : work.endOf(outcome));
  };
  /** The old one given back where the name is free, by what stands there afterwards and not by what a run said; whoever gave another one meanwhile keeps it. */
  const back = async (end: End): Promise<End> => {
    if (first.entry !== null && (await now()) === 'absent') await run(JSON.stringify(first.entry), 'absent', false);
    const is = await now();
    return is === item.was ? end : is === 'absent' ? refused('gone') : { is: 'changed' };
  };
  // A run that was ended or failed can have done it all the same, so what stands there decides.
  if (first.entry !== null) {
    const end = await run(null, item.was);
    if (goal === null) {
      const is = await now();
      return is === 'absent' ? { is: 'done' } : is === item.was ? (end ?? refused('claude')) : { is: 'changed' };
    }
    if (end !== null) return begun ? back(end) : end; // one that was stopped as it waited took nothing away
  }
  if (goal === null) return { is: 'done' };
  const wanted = word(first.rowOf(goal));
  const end = await run(JSON.stringify(goal), 'absent');
  const is = await now();
  if (is === wanted) return { is: 'done' };
  return is !== 'absent' ? { is: 'changed' } : back(end ?? refused('claude'));
}

/** Where the item at work waits for its person, once what came back was brought to it. */
export async function visited(login: Login | null, came: string | undefined): Promise<Visit | null> {
  if (login !== null && came !== undefined) await login.came(came);
  return login?.visit() ?? null;
}
