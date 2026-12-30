// An item about a connector, done here (RW10 G11, P3; ./apply.ts has the plugins' and calls this one). Claude Code takes an
// entry whole on standard input and changes none, so one that is there is taken away and given anew, and given back as it
// was where Claude Code doesn't take the new one. What it says is read for the reason alone: it can quote a key.
import { homedir } from 'node:os';
import type { End, Item, WhyRefused } from '@shared/customized/act';
import { connectorWord, type Visit } from '@shared/customized/act-connectors';
import { marksUnder } from '@shared/customized/marks';
import type { PluginsOutcome } from '@shared/ipc/schema/plugins';
import { ADD_JSON_STDIN_VERSION, mcpEntryJson, type McpEntry, type McpPair } from '@shared/plugins/cli';
import type { BinaryCheck } from '../binary-info';
import { compareVersions } from '../engine-compat';
import { pluginsEnvironment, type PreRunCheck } from '../plugins/runner';
import { login as startLogin, type Login } from './login';
import { lookAtConnectors, type ConnectorNow, type LookDeps } from './look';

export type ConnectorItem = Extract<Item, { do: `connector-${string}` }>;
export const isConnectorItem = (item: Item): item is ConnectorItem => item.do.startsWith('connector-');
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

/** A path below the asker's home as the one below this one's. Not in an address, and in no header. */
export function movedHome(entry: McpEntry, from: string | undefined, to: string): McpEntry {
  if (from === undefined || entry.type !== 'stdio') return entry;
  const path = new RegExp(`(?<![\\w.%~/-])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/:;"'\\s,)])`, 'g');
  const move = (value: string): string => (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : value.replace(path, () => to));
  return { ...entry, command: move(entry.command), args: entry.args.map(move), env: entry.env.map(({ name, value }) => ({ name, value: move(value) })) };
}
const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const joined = (was: unknown, pairs: readonly McpPair[]): Record<string, unknown> => ({ ...asRecord(was), ...Object.fromEntries(pairs.map(({ name, value }) => [name, value])) });

/** The entry an item comes to, whole; null: something it was to keep isn't there. */
function goalOf(item: Extract<ConnectorItem, { do: 'connector-add' | 'connector-put' | 'connector-set' }>, now: ConnectorNow): Record<string, unknown> | null {
  if (item.do === 'connector-set') {
    const field = typeof now.entry?.command === 'string' ? 'env' : 'headers';
    return now.entry && { ...now.entry, [field]: joined(now.entry[field], item.values) };
  }
  const goal = JSON.parse(mcpEntryJson(movedHome(item.entry as McpEntry, item.home, now.home))) as Record<string, unknown>;
  const keep = item.do === 'connector-put' ? (item.keep ?? []) : [];
  const field = item.entry.type === 'stdio' ? 'env' : 'headers';
  const theirs = asRecord(now.entry?.[field]);
  return keep.some((name) => typeof theirs[name] !== 'string') ? null : keep.length === 0 ? goal : { ...goal, [field]: { ...Object.fromEntries(keep.map((name) => [name, theirs[name]])), ...asRecord(goal[field]) } };
}

export async function doConnector(key: string, item: ConnectorItem, { path, version }: BinaryCheck, work: AtWork, deps: ConnectorDeps): Promise<End> {
  const mark = marksUnder(key);
  const look = async (): Promise<ConnectorNow> => (await lookAtConnectors(key, [item.id], deps)).get(item.id)!;
  const word = (row: ConnectorNow['row']): string => connectorWord(mark, row);
  const first = await look();
  const { cwd } = first;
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

  /** Null: it did it. `be`: what it must be right before. */
  const run = async (json: string | null, be: string, stoppable = true): Promise<End | null> => {
    if (stoppable && work.stopped()) return { is: 'stopped' };
    let halted: End | null = null;
    const outcome = await deps.mcp(item.id, json, cwd, path, async () => {
      halted = word((await look()).row) === be ? null : { is: 'changed' };
      return halted === null ? null : work.halted;
    }, (opId) => { if (stoppable) work.ref(opId); });
    work.ref(null);
    return halted ?? (outcome.ok ? null : work.endOf(outcome));
  };
  if (first.entry !== null) {
    const end = await run(null, item.was);
    if (end !== null) return end;
  }
  if (goal !== null) {
    const end = await run(JSON.stringify(goal), 'absent');
    if (end !== null) {
      if (end.is === 'changed' || (await look()).row !== undefined) return { is: 'changed' }; // somebody gave one of that name meanwhile
      if (first.entry === null || (await run(JSON.stringify(first.entry), 'absent', false)) === null) return end;
      return refused('gone');
    }
  }
  return ((await look()).row === undefined) === (goal === null) ? { is: 'done' } : refused('claude');
}

/** Where the item at work waits for its person, once what came back was brought to it. */
export async function visited(login: Login | null, came: string | undefined): Promise<Visit | null> {
  if (login !== null && came !== undefined) await login.came(came);
  return login?.visit() ?? null;
}
