// What a call's line says, in one place: the line, find and copy all read it from here (spec 2026-12-23, binding 9). The
// words are the call's own (the description or title the model gave, in the past once it is done; the file; the
// question), then why it failed, then facts read from its result. Nothing here reads a store or a clock.
import { isWebFetch } from '@shared/engine/web-fetch';
import { baseName, hostOf, plural, RAN_THEN, sizeCopy } from './copy';
import { machinesNow } from './listing';
import { nameOf } from './message';
import { parseAddress } from './sminos';
import { isCuaJsTool, MCP_TOOL } from './classify';
import { shellToolOf } from './blocked';
import { shortCommand } from './short-command';
import { doing, past, verbOf } from './inflect';
import { commandKind } from './shell';
import { duration } from './time';
import { livesOn } from './outcome';
import type { Cell, Fact, LinePiece } from './rows';

export type { Fact, LinePiece } from './rows';

const plain = (text: string): LinePiece => ({ text, as: 'plain' });
const name = (text: string): LinePiece => ({ text, as: 'name' });
const SPACE = plain(' ');
export const textOf = (pieces: readonly LinePiece[]): string => pieces.map((piece) => piece.text).join('');
export const lowerFirst = (text: string): string => (/^[A-Z][a-z'’]*(?:[\s,.:;-]|$)/.test(text) && !/^I\b/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

/** A label's code marks: a span between two backticks is code, an unclosed one stays as written. */
export function codePieces(text: string): LinePiece[] {
  const parts = text.split('`');
  if (parts.length < 3) return [plain(text)];
  return parts.flatMap((part, i): LinePiece[] => (i % 2 === 0 ? (part === '' ? [] : [plain(part)]) : i === parts.length - 1 ? [plain(`\`${part}`)] : [{ text: part, as: 'code' }]));
}

// The paths of one list by their file's name, read once however many of its lines are asked about
const byName = new WeakMap<readonly string[], Map<string, Map<string, string[]>>>();
function namesakes(peers: readonly string[]): Map<string, Map<string, string[]>> {
  let held = byName.get(peers);
  if (held === undefined) {
    held = new Map();
    for (const peer of peers) {
      const name = baseName(peer);
      const paths = held.get(name) ?? new Map<string, string[]>();
      if (!paths.has(peer)) paths.set(peer, peer.split('/').filter(Boolean));
      held.set(name, paths);
    }
    byName.set(peers, held);
  }
  return held;
}
export function shortestFileSuffix(path: string, peers: readonly string[]): string {
  const parts = path.split('/').filter(Boolean);
  const others = [...(namesakes(peers).get(baseName(path)) ?? [])].flatMap(([peer, its]) => (peer === path ? [] : [its]));
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const suffix = parts.slice(-depth).join('/');
    if (!others.some((other) => other.slice(-depth).join('/') === suffix)) return suffix;
  }
  return path;
}

// Whether a call failed, by its status or by what its output says (a test run behind a pipe); a search that found
// nothing did not. A failed call has its reason in `error`, where it gave one.
export const failedCall = (cell: Cell): boolean => cell.error !== undefined || (cell.status === 'error' && cell.outcome?.none === undefined && cell.outcome?.fine === undefined);
export const standingFailure = (cell: Cell): boolean => failedCall(cell) && cell.repaired !== true;

// The model's own label: a refusal's diagnostic, a stopped call's one form, a call the engine moved to the background
const asLabelled = (cell: Cell) => cell.classification.denial !== null || cell.status === 'stopped' || cell.moved === true;

type Form = 'doing' | 'done' | 'base';
// A failed call reads what was tried, in the words it was tried in: "Sign the release build", then its reason
const formOf = (cell: Cell): Form => (cell.status === 'running' || cell.away === true ? 'doing' : failedCall(cell) || cell.large?.ranThen === true ? 'base' : 'done');
const inForm = (base: string, form: Form) => (form === 'doing' ? doing(base) : form === 'done' ? past(base) : base);

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const firstLine = (text: string) => text.trim().split(/\r?\n/, 1)[0]!.trim().replace(/(?<!\.)\.$/, '');
const cut = (text: string, columns = 72) => (text.length > columns ? `${text.slice(0, columns - 1).trimEnd()}…` : text);
const quoted = (text: string) => plain(`“${cut(firstLine(text)).replaceAll('“', '‘').replaceAll('”', '’')}”`);

// ---------------------------------------------------------------------------------------------------------------------
// A server's tool

const WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g;
/** A server as a person names it: "Linear" of `claude_ai_Linear`, "exa" of `plugin_exa_exa`. */
export function serverName(server: string): string {
  const parts = server.replace(/^claude_ai_/, '').replace(/^plugin_/, '').split('_').filter(Boolean);
  const own = server.startsWith('plugin_') ? [...new Set(parts)] : parts;
  return own.join(' ');
}
// Verbs whose call makes or sends something, so its `title` or `description` is the thing's own, not the call's
const MAKES = new Set(['create', 'save', 'update', 'add', 'edit', 'send', 'post', 'write', 'draft', 'set', 'comment', 'publish', 'upload', 'rename', 'schedule', 'append', 'reply', 'submit', 'open', 'close', 'merge', 'delete', 'remove', 'archive', 'assign', 'move', 'insert']);
const verbOfTool = (tool: string): string | null => verbOf((tool.match(WORD)?.[0] ?? '').toLowerCase());
/** Whether a server's tool, by its name's verb, changes something. */
export const makesSomething = (tool: string): boolean => MAKES.has(verbOfTool(tool) ?? '');

// "Create an issue in Linear" of `create_issue`; null where the name does not open with a known verb
function toolPhrase(tool: string, server: string): string | null {
  const [verb, ...rest] = (tool.match(WORD) ?? []).map((word) => word.toLowerCase());
  if (verb === undefined || verbOf(verb) === null || rest.length > 4) return null;
  const only = rest.length === 1 ? rest[0]! : null;
  const thing = rest.length === 0 ? '' : ` ${only !== null && !/s$/.test(only) ? (/^[aeiou]/.test(only) ? 'an ' : 'a ') : ''}${rest.join(' ')}`;
  return `${verb[0]!.toUpperCase()}${verb.slice(1)}${thing} in ${server}`;
}

// What a call of a tool does, where only the tool's name is known
const TOOL_DOING: Readonly<Record<string, string>> = {
  Bash: 'Running a command', PowerShell: 'Running a command', Monitor: 'Watching a command', Read: 'Reading files', NotebookRead: 'Reading files', LS: 'Looking through files', Grep: 'Looking through files', Glob: 'Looking for files',
  Edit: 'Editing files', MultiEdit: 'Editing files', Write: 'Writing a file', NotebookEdit: 'Editing files', WebSearch: 'Searching the web', Agent: 'Starting an agent', Task: 'Starting an agent',
  Skill: 'Reading a skill', SendMessage: 'Sending a message', MessageAgent: 'Sending a message', TodoWrite: 'Updating its steps', TaskCreate: 'Updating its steps', TaskUpdate: 'Updating its steps',
};
/** What a call of a tool does in the words of a row, by the tool's name alone; null where the name says nothing to a person. */
export function toolDoing(tool: string): string | null {
  if (isWebFetch(tool)) return 'Reading a page';
  const mcp = MCP_TOOL.exec(tool);
  if (mcp === null) return Object.hasOwn(TOOL_DOING, tool) ? TOOL_DOING[tool]! : null;
  const phrase = isCuaJsTool(tool) ? null : toolPhrase(mcp[2]!, serverName(mcp[1]!));
  return phrase === null ? null : doing(phrase);
}

function mcpPieces(cell: Cell, server: string, tool: string, input: Record<string, unknown>, form: Form): LinePiece[] {
  const shown = isCuaJsTool(cell.toolName) ? 'computer use' : serverName(server);
  const where: LinePiece[] = [SPACE, { text: isCuaJsTool(cell.toolName) ? shown : `${shown} · ${tool}`, as: 'faint' }];
  const makes = makesSomething(tool);
  const given = str(input.title) ?? str(input.description) ?? (makes ? null : str(input.summary));
  if (!makes && given !== null) return [...codePieces(inForm(cut(firstLine(given), 160), form)), ...where];
  const phrase = toolPhrase(tool, shown);
  if (phrase !== null) return [plain(inForm(phrase, form)), ...(makes && str(input.title) !== null ? [SPACE, quoted(str(input.title)!)] : [])];
  return [plain(inForm('Use', form)), SPACE, plain(shown), ...(isCuaJsTool(cell.toolName) ? [] : [{ text: ` · ${tool}`, as: 'faint' as const }])];
}

// ---------------------------------------------------------------------------------------------------------------------
// The engine's own tools

function nativePieces(cell: Cell, input: Record<string, unknown>, form: Form): LinePiece[] | null {
  const say = (base: string, ...rest: LinePiece[]): LinePiece[] => [plain(inForm(base, form)), ...rest.flatMap((piece) => [SPACE, piece])];
  const id = str(input.taskId) ?? str(input.task_id);
  switch (cell.toolName) {
    case 'Skill': return str(input.skill) === null ? null : say('Read the skill', name(str(input.skill)!.replace(/^\//, '')));
    case 'CronCreate': return str(input.prompt) === null ? null : say('Schedule', quoted(str(input.prompt)!));
    case 'CronDelete': return say('Remove a schedule');
    case 'CronList': return say('Look up the schedules');
    case 'ScheduleWakeup': return typeof input.delaySeconds === 'number' ? say(`Set itself to continue in ${duration(input.delaySeconds * 1000)}`) : null;
    case 'TaskCreate': return str(input.subject) === null ? null : say('Add a step:', name(cut(firstLine(str(input.subject)!))));
    case 'TaskUpdate': return id === null ? null : typeof input.status === 'string' ? say(input.status === 'completed' ? `Finish step ${id}` : input.status === 'in_progress' ? `Start step ${id}` : `Set step ${id} to ${input.status.replaceAll('_', ' ')}`) : say(`Update step ${id}`);
    case 'TaskList': case 'TaskGet': return say('Read its steps');
    case 'TodoWrite': return say('Update its steps');
    case 'TaskStop': case 'KillShell': return say('Stop a background task');
    case 'TaskOutput': case 'BashOutput': return say('Read what a background task printed');
    case 'AgentRegistry': return registryPieces(cell, input, say);
    case 'SearchThreads': return foundPieces(cell, input, say);
    case 'ListEnv': {
      const listing = cell.outcome?.listing;
      return say(listing?.kind === 'machines' ? `Check ${plural(machinesNow(listing).length, 'machine')}` : 'Check the machines');
    }
    case 'StopThread': {
      const listing = cell.outcome?.listing;
      const stopped = listing?.kind === 'stopped' ? (listing.name ?? nameOf(listing.target)) : str(input.target) === null ? null : nameOf(parseAddress(str(input.target)!));
      return say(listing?.kind === 'stopped' && listing.outcome === 'retired' ? 'Retire' : 'Stop', name(stopped ?? 'a session'), ...(listing?.kind === 'stopped' && listing.outcome === 'unknown' ? [UNCONFIRMED] : []));
    }
    case 'EnterWorktree': return str(input.name) ?? str(input.path) ? say('Move to the worktree', name(baseName(str(input.name) ?? str(input.path)!))) : say('Move to a new worktree');
    case 'ExitWorktree': return say('Leave the worktree');
    default: return null;
  }
}

type Say = (base: string, ...rest: LinePiece[]) => LinePiece[];
const KEYWORD_SCOPES = new Set(['org', 'channels', 'subagents', 'self']);
function registryPieces(cell: Cell, input: Record<string, unknown>, say: Say): LinePiece[] {
  const scope = str(input.scope);
  const listing = cell.outcome?.listing;
  const one = scope?.startsWith('@') ? parseAddress(scope) : null;
  if (scope === 'self') return say('Look up its own address');
  if (one !== null) return say('Look up', name(listing?.kind === 'sessions' && listing.sessions.length === 1 ? listing.sessions[0]!.name : nameOf(one)));
  if (listing?.kind !== 'sessions') return say(scope === 'subagents' ? 'Look up the agents' : 'Look up the sessions');
  if (listing.sessions.length === 0) return say(`Look up ${plural(listing.agents.length, 'agent')}`);
  const projects = new Set(listing.sessions.map((session) => session.project));
  const project = projects.size === 1 ? [...projects][0]! : null;
  const where = project ?? (scope !== null && !KEYWORD_SCOPES.has(scope) ? scope : null);
  return say(`Look up ${plural(listing.sessions.length, 'session')}`, ...(where === null ? (scope === 'org' ? [plain('in every project')] : []) : [plain('in'), name(where)]));
}
function foundPieces(cell: Cell, input: Record<string, unknown>, say: Say): LinePiece[] {
  const listing = cell.outcome?.listing;
  const asked = str(input.query);
  const about = asked === null ? [] : [plain('about'), quoted(asked)];
  return listing?.kind === 'found' ? say(listing.found.length === 0 ? 'Find no sessions' : `Find ${plural(listing.found.length, 'session')}`, ...about) : say('Look for sessions', ...about);
}

function shellPieces(cell: Cell, command: string, description: string | null, form: Form): LinePiece[] {
  const landed = cell.outcome?.landed;
  // What landed is said in the words of what landed, over the model's: the number is the fact the reader needs
  if (landed !== undefined && form === 'done' && (description === null || livesOn(landed))) {
    return [plain(landed.label), SPACE, name(landed.name), ...(landed.rest === undefined ? [] : [SPACE, plain(landed.rest)])];
  }
  const away = cell.away === true ? [plain(' in the background')] : [];
  if (cell.toolName === 'Monitor') {
    const what = description ?? 'a background command';
    const own = verbOf(what) !== null;
    return [...codePieces(own ? inForm(what, form) : `${inForm('Watch', form)} ${lowerFirst(what)}`)];
  }
  if (description) return [...codePieces(inForm(firstLine(description), form)), ...away];
  const shell = shellToolOf(cell.toolName);
  const native = nativePieces(cell, {}, form);
  if (shell === null) return native ?? [plain(`${inForm('Run', form)} ${cell.toolName}`)];
  const short = shortCommand(command, shell);
  if (short === null && form === 'base' && /^(?:ended|failed) /.test(cell.error ?? '')) return [plain('A command')]; // its reason follows: "A command ended with code 2"
  return [plain(inForm('Run', form)), SPACE, ...(short === null ? [plain('a command')] : [{ text: short, as: 'code' as const }]), ...away];
}

const filePieces = (verb: string, path: string, peers: readonly string[]): LinePiece[] => [{ text: verb, as: 'verb' }, SPACE, { text: shortestFileSuffix(path, peers) || path, as: 'target' }];

// Whose tool it was, said after a lone call's words, is left out among several; "Used notes · tidy" says nothing else
const UNCONFIRMED: LinePiece = { text: 'not confirmed', as: 'faint' };
export const withoutTool = (pieces: readonly LinePiece[]): readonly LinePiece[] => {
  const last = pieces.at(-1);
  return last?.as === 'faint' && last.text !== UNCONFIRMED.text && pieces.at(-2)?.text === ' ' ? pieces.slice(0, -2) : pieces;
};

/** What a call's own line reads, its reason and its facts aside. `peers`: the paths its file is told apart from;
 *  `tried`: in the words it was tried in, for one that is held and so not running. */
export function wordsOfCall(cell: Cell, peers: readonly string[] = [], tried = false): LinePiece[] {
  if (asLabelled(cell)) return codePieces(cell.label);
  const { detail } = cell;
  const form = tried ? 'base' : formOf(cell);
  switch (detail.kind) {
    case 'shell': return shellPieces(cell, detail.command, detail.description?.trim() ? detail.description : null, form);
    case 'edit': return filePieces(inForm(detail.change === 'create' ? 'Create' : detail.change === 'delete' ? 'Delete' : 'Edit', form), detail.filePath, peers);
    case 'read':
      if (cell.toolName === 'LS') return filePieces(inForm('Look through', form), detail.files[0]?.path ?? '', peers);
      return detail.files.length === 1 ? filePieces(inForm('Read', form), detail.files[0]!.path, peers) : [plain(`${inForm('Read', form)} ${plural(detail.files.length, 'file')}`)];
    case 'search': {
      if (detail.query === '') return [plain(inForm(cell.toolName === 'Glob' ? 'Look for files' : 'Search the files', form)), ...(detail.scope === null ? [] : [plain(` in ${baseName(detail.scope) || detail.scope}`)])]; // left out of a saved copy
      const where = detail.scope === null ? [] : [plain(` in ${baseName(detail.scope) || detail.scope}`)];
      return [plain(inForm(cell.toolName === 'Glob' ? 'Look for files named' : 'Look for', form)), SPACE, { text: cut(firstLine(detail.query)), as: 'code' }, ...where];
    }
    case 'web':
      if (detail.url === null && !detail.query) return [plain(inForm(isWebFetch(cell.toolName) ? 'Read a page' : 'Search the web', form))]; // left out of a saved copy
      if (detail.url !== null && isWebFetch(cell.toolName)) return [plain(inForm('Read a page on', form)), SPACE, name(hostOf(detail.url))];
      return [plain(inForm('Search the web for', form)), SPACE, quoted(detail.query ?? '')];
    case 'mcp': return cell.label.startsWith('Used ') ? mcpPieces(cell, detail.server, detail.tool, record(detail.input), form) : codePieces(cell.label);
    case 'generic': {
      const input = record(detail.input);
      const native = nativePieces(cell, input, form);
      if (native !== null) return native;
      if (!cell.label.startsWith('Used ')) return codePieces(cell.label);
      const given = str(input.title) ?? str(input.description);
      return given === null ? [plain(inForm('Use', form)), SPACE, plain(cell.toolName)] : [...codePieces(inForm(cut(firstLine(given), 160), form)), SPACE, { text: cell.toolName, as: 'faint' }];
    }
    case 'image': {
      const mcp = MCP_TOOL.exec(cell.toolName);
      if (mcp) return cell.label.startsWith('Used ') ? mcpPieces(cell, mcp[1]!, mcp[2]!, { title: detail.title }, form) : codePieces(cell.label);
      return detail.caption === null ? codePieces(cell.label) : filePieces(inForm(cell.toolName === 'Read' ? 'Look at' : 'Open', form), detail.caption, peers);
    }
    default: return codePieces(cell.label);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Facts, and what a call weighs in its run's line

export const testsFact = (tests: { passed: number; failed: number }): Fact =>
  tests.failed > 0 ? { text: `${tests.failed.toLocaleString('en-US')} failed`, tone: 'bad' } : { text: `${tests.passed.toLocaleString('en-US')} passed`, tone: 'good' };

const LONG_STEP_MS = 2000;
export const LONG_LINE_MS = 5000;
/** What a finished call's result shows, after its words: a test run's count, nothing found, how long it took. Lines
 *  changed are drawn from `counts` in the diff's colours, so they are no fact here. */
export function factsOf(cell: Cell, longMs: number = LONG_STEP_MS): Fact[] {
  if (cell.status === 'running' || cell.status === 'denied' || cell.status === 'stopped' || cell.moved === true) return [];
  const facts: Fact[] = [];
  const { outcome } = cell;
  if (cell.large?.ranThen === true) return [{ text: RAN_THEN }];
  if (cell.large !== undefined && cell.large.leftOut !== true) facts.push({ text: sizeCopy(cell.large.length) }); // RW5
  if (outcome?.none !== undefined) facts.push({ text: outcome.none });
  if (outcome?.ended !== undefined) facts.push({ text: outcome.ended });
  if (outcome?.tests !== undefined && outcome.tests.failed === 0) facts.push(testsFact(outcome.tests));
  if (outcome?.found !== undefined) facts.push({ text: outcome.found });
  const ms = cell.endedAt === null || cell.away === true ? 0 : Date.parse(cell.endedAt) - Date.parse(cell.startedAt);
  if (ms >= longMs && cell.detail.kind !== 'edit') facts.push({ text: duration(ms) });
  return facts;
}

/** 0: it changed something; 1: it checked; 2: it did something this cannot name; 3: it read. */
export function rankOf(cell: Cell): 0 | 1 | 2 | 3 {
  const { detail } = cell;
  if (cell.outcome?.landed !== undefined || detail.kind === 'edit') return 0;
  if (detail.kind === 'shell') return cell.toolName === 'Monitor' || shellToolOf(cell.toolName) === null ? 2 : ({ change: 0, check: 1, other: 2, read: 3 } as const)[commandKind(detail.command)];
  if (detail.kind === 'read' || detail.kind === 'search' || detail.kind === 'web' || cell.toolName === 'ToolSearch' || cell.toolName === 'Skill') return 3;
  if (/^(?:Todo|Task)/.test(cell.toolName)) return 3; // its own bookkeeping
  const mcp = MCP_TOOL.exec(cell.toolName);
  return mcp !== null && makesSomething(mcp[2]!) ? 0 : 2;
}
