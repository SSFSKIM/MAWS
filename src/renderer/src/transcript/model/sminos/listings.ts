// AgentRegistry's, SearchThreads' and ListEnv's results, read back into what they list (doperpowers sminos: `cmd_list`,
// `cmd_subagents`, `session_lines`, `formatSearchResult`, `env_text`). A line not understood goes to `rest`, as does a
// note or a count of what was left out; the hints meant for the model alone are dropped. Pure.
import { parseAddress } from './address';
import { agentRow, session, sessionRow, stateOf, strangerRow, type ListedAgent, type ListedSession } from './rows';

export interface Registry {
  sessions: ListedSession[];
  agents: ListedAgent[];
  agentsOf: string | null; // the short id of the session the agents are of, when it is not the caller
  self: { name: string; id: string | null } | null;
  rest: string[];
}

const ID = '([0-9a-f]{8})';
const YOU = new RegExp(`^you: (.+) \\[${ID}\\]$`);
const SELF = new RegExp(`^self: (.+?) {2}(@.+) {2}\\[${ID}\\]$`);
const SELF_ALONE = new RegExp(`^self: ${ID} {2}\\(not a member`);
const AGENTS = /^subagents(?: \[| of )/;
const AGENTS_OF = new RegExp(`^subagents of \\S.* \\[${ID}\\]`);
const AGENT_COUNTS = /^ {2}\[\d+ running\b/;
const REACH = /^reach: MessageAgent\(\{? ?to: "((?:\\.|[^"\\])*)"/;
const REACH_HELD = /\(the stopped thread is not woken: (.*); the message is held|\((released for memory: .*)\)$/;
const FIELD = /^ {2}([a-z ]+?)(?: \(\d+[smhd]\))?: +(.*)$/;
const CLI_HINT = / — sminos list(?: .*)?$/; // how the model would ask for what a count left out
const EXPLAINS_ITSELF = /^\(runs on .*; subagents can only be listed on that machine\)$/;

/** The one-session layout's line for it: `now planner#4f2a91c0, acme on studio: idle (its session continued)`. */
function whoLine(line: string): ListedSession | null {
  const opens = /^ {2}(?:now|went on as) /.exec(line);
  const state = / on (\S+): (busy|idle|waiting|stopped|gone|vacant|retired|\?)(?: \(its session .*\))?$/.exec(line);
  const label = opens ? /^([^#]+)#([0-9a-f]{1,8})(?: \([^)]*\))?, /.exec(line.slice(opens[0].length)) : null;
  if (!opens || !state || !label) return null;
  return session({ name: label[1]!, id: label[2]!, project: line.slice(opens[0].length + label[0].length, state.index), machine: state[1]!, state: stateOf(state[2]) });
}

const addressIn = (quoted: string) => quoted.replaceAll('\\"', '"');

/** A line under a session that says more of it; false when it is none known. */
function describe(one: ListedSession, line: string): boolean {
  const reach = REACH.exec(line.trim());
  if (reach) {
    one.address = addressIn(reach[1]!);
    const held = REACH_HELD.exec(line);
    one.held = held?.[1] ?? held?.[2] ?? null;
    return true;
  }
  const field = FIELD.exec(line);
  const value = field?.[2]?.trim() || null;
  switch (field?.[1]) {
    case 'doing': one.doing = value; return true;
    case 'works on':
    case 'charge': one.doing ??= value; return true;
    case 'made': one.made = value; return true;
    case 'next': one.next = value; return true;
    default: return false;
  }
}

export function parseRegistry(text: string): Registry | null {
  const registry: Registry = { sessions: [], agents: [], agentsOf: null, self: null, rest: [] };
  let heading: string | null = null;
  let part: 'sessions' | 'strangers' | 'agents' | 'one' | 'self' = 'sessions';
  let one: ListedSession | null = null;
  const rest = (line: string) => registry.rest.push(line.trim().replace(CLI_HINT, ''));
  const lines = text.split('\n').map((line) => line.trimEnd());
  for (const [at, line] of lines.entries()) {
    if (line === '') continue;
    const self = SELF.exec(line) ?? SELF_ALONE.exec(line);
    const you = self ? null : YOU.exec(line);
    if (you) registry.self = { name: you[1]!, id: you[2]! };
    else if (self) {
      const id = self[3] ?? self[1]!;
      registry.self = { name: self[1]!, id };
      one = session({ address: self[2] ?? '', name: self[1]!, id });
      registry.sessions.push(one);
      part = 'self';
    } else if (AGENTS.test(line)) {
      part = 'agents';
      registry.agentsOf = AGENTS_OF.exec(line)?.[1] ?? null;
    } else if (line === 'other live sessions (not members)') part = 'strangers';
    else if (line === '(no project)') [heading, part] = ['', 'sessions'];
    else if (/^@.*:$/.test(line)) part = 'one';
    else if (line.startsWith('# ')) [heading, part] = [null, 'sessions'];
    else if (part === 'agents' && AGENT_COUNTS.test(line)) continue;
    else if (part === 'self' && one && FIELD.test(line)) {
      const [, key, value] = FIELD.exec(line)!;
      if (key === 'project') one.project = value!.replace(/ \([^()]*\)$/, '');
      else if (key === 'machine') one.machine = value!;
      else if (key === 'channels') rest(line);
    } else if (part === 'one') {
      const found = whoLine(line);
      if (found) registry.sessions.push((one = found));
      else if (!(one && describe(one, line)) && !EXPLAINS_ITSELF.test(line)) rest(line);
    } else if (line.startsWith('  ')) {
      const agent = part === 'agents' ? agentRow(line) : null;
      const row = part === 'agents' ? null : part === 'strangers' ? strangerRow(line) : sessionRow(line, heading);
      if (agent) registry.agents.push(agent);
      else if (row) add(registry.sessions, { ...row, project: row.project || null });
      else rest(line);
    } else if (part !== 'agents' && sessionRow(lines[at + 1] ?? '', line)) [heading, part] = [line, 'sessions'];
    else rest(line);
  }
  return registry.sessions.length + registry.agents.length > 0 || registry.self ? registry : null;
}

/** A session listed again under a channel it is in stays one, and takes the project the second row names. */
function add(sessions: ListedSession[], row: ListedSession): void {
  const known = sessions.find((other) => (row.id !== null ? other.id === row.id : row.address !== '' && other.address === row.address) && other.name === row.name);
  if (known) known.project ??= row.project;
  else sessions.push(row);
}

export interface FoundSession extends ListedSession {
  why: string | null;
}

/** A match's first line: `@acme/4f2a91c0  planner  (acme on studio, idle)`. */
function matchLine(line: string): FoundSession | null {
  const inside = line.lastIndexOf('  (');
  const head = /^(@"[^"]*"|@\S+|\(unknown\)) {2}(.*)$/.exec(line.slice(0, Math.max(0, inside)));
  const comma = line.lastIndexOf(', ');
  if (!head || comma < inside || !line.endsWith(')')) return null;
  const place = line.slice(inside + 3, comma);
  const on = place.lastIndexOf(' on ');
  const address = head[1]!.startsWith('@') ? head[1]! : '';
  const id = address === '' ? null : parseAddress(address).id;
  return {
    ...session({ address, name: head[2]!.trim() || id || address, id, project: (on < 0 ? place : place.slice(0, on)) || null, machine: on < 0 ? null : place.slice(on + 4), state: stateOf(line.slice(comma + 2, -1)) }),
    why: null,
  };
}

export function parseSearch(text: string): { found: FoundSession[]; rest: string[] } | null {
  const none = /^\s*no (?:matching sessions found|session matches)(?:\.|: (.*))?\s*$/i.exec(text);
  if (none) return { found: [], rest: none[1] ? [none[1]] : [] };
  const found: FoundSession[] = [];
  const rest: string[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const match = matchLine(line.trimEnd());
    const last = found.at(-1);
    const why = /^ {2}why: (.*)$/.exec(line);
    if (match) found.push(match);
    else if (last && why) last.why = why[1]!.trim() || null;
    else if (last && line.startsWith('  status: ended/unreachable')) last.address = '';
    else if (!(last && describe(last, line))) rest.push(line.trim());
  }
  return found.length > 0 ? { found, rest } : null;
}

export interface ListedMachine {
  name: string;
  here: boolean;
  online: boolean | null;
  retired: boolean; // out of the org for good, unlike one that is offline
  since: string | null; // when an offline one was last seen, as written
  canStart: boolean | null;
  why: string | null;
  hasProject: boolean | null;
}

export interface Machines {
  project: string | null;
  machines: ListedMachine[];
  rest: string[];
}

const ONLINE = /^(?:online\b|devcloud VM \()/; // older plugins list a running cloud VM by its state
const OFFLINE = /^offline\b|\bnot live \(/;

export function parseMachines(text: string): Machines | null {
  const answer: Machines = { project: null, machines: [], rest: [] };
  let me: string | null = null;
  let canStart: boolean | null = null;
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.startsWith('Cloud VMs: ') || /^ {4,}other declared checkouts: /.test(line)) continue;
    if (line.startsWith('Environment: ')) {
      const facts = new Map(line.slice('Environment: '.length).split(' | ').map((fact) => [fact.slice(0, fact.indexOf(': ')), fact.slice(fact.indexOf(': ') + 2)] as const));
      me = facts.get('machine') ?? null;
      answer.project = facts.get('project') ?? null;
      continue;
    }
    if (/^Spawnable hosts\b.*:$/.test(line)) canStart = true;
    else if (line === 'Unavailable hosts:') canStart = false;
    else {
      const row = canStart === null ? null : /^ {2}(\S+) {2,}(\S.*)$/.exec(line);
      if (row) answer.machines.push(machine(row[1]!, row[2]!, canStart!, me));
      else answer.rest.push(line.trim());
    }
  }
  return me !== null || answer.machines.length > 0 ? answer : null;
}

function machine(name: string, said: string, canStart: boolean, me: string | null): ListedMachine {
  const here = said.startsWith('this machine') || name === me;
  const retired = said.startsWith('retired');
  const hasProject = /\bno declared checkout for /.test(said) ? false : /\bdeclared checkout for /.test(said) ? true : null;
  return {
    name, here, online: here || ONLINE.test(said) ? true : retired || OFFLINE.test(said) ? false : null, retired,
    since: /\(last seen ([^)]*)\)/.exec(said)?.[1] ?? null, canStart,
    why: canStart ? null : said.replace(/^online(?: — | \(peer-rpc ready\), but )/, '').replace(/ \(last seen [^)]*\)$/, ''),
    hasProject,
  };
}
