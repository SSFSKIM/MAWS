// The light form of a session's event (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "Cut by weight"):
// the event with its long texts cut to a head, so that an opening can carry every event of a launch. The host makes it
// and a reader takes it, through the same reducers as a whole event, so what the reader works out about the present
// must not change with it. That is held by `src/shared/host/light-launch.test.ts`, over generated launches.
//
// What is cut, by what the string means:
//  - `text`: words that are read. Cut to a head, wherever in the field's value they stand.
//  - `whole`: a fact, never cut. An id, a time, a number, a flag, a name, a code, a path or a link; words another part
//    of the app looks up or tells apart (the engine's sentence for a task's end); and everything said to or by MAWS's own
//    question and delivery tools, whose text a reader takes facts from (which question was asked, revised, answered).
//  - `undrawn`: a list no view of a session draws (the commands and tools an engine offers, repeated at every init, and
//    more than half of a short launch's light form). Left out; who needs one asks for the event.
//  - `framed`: words inside a frame the reader takes facts from (who sent it, that it is a hand-back). The words are
//    cut and the frame stays.
//  - `call`: a call's input, whose words are cut and whose names are not (whom an agent is, whom a message goes to).
// What a tool answered is cut by its tool (`answerOf`): a later event's row can take a fact from it.
// `RULES` says it for every kind and every field that can hold a free text. A new kind, or a new field, does not compile
// until it is given a rule.
import { ASK_STEER_OPENING } from '../maws/ask';
import { HISTORICAL_SEND_FILE } from '../maws/send-file';
import { MAWS_SERVER_NAME } from '../maws/tools';
import { SHEET_TOOL } from '../sheet/form';
import { LOCAL_COMMAND_TAG } from '../engine/engine-markers';
import { framedWords } from '../engine/peer-envelope';
import type { EventBase, EventKind, SessionEvent } from './events';
import { utf8Length } from './history-window';

/** How long the head of a cut text is, in UTF-16 units. */
export const LIGHT_HEAD = 256;
// The head of what another agent or session says, and of a task's last words: the row of what started it, which can stand
// turns before, shows their first line of plain words, and a report can open with a heading and tags.
const REPORT_HEAD = 1024;
/** The head of a text that is too large for an opening's newest part, which carries it light. */
export const LARGE_HEAD = 8 * 1024;

/**
 * One cut: where it stands in the event (`content.0.text`), and the length of what stood there, in UTF-16 units; of a
 * list of texts, theirs together; of a list left out, its entries.
 */
export type CutText = readonly [at: string, length: number];
/** An event with at least one text cut. An event with none is whole, and carries no mark, however old it is. */
export type LightEvent = SessionEvent & { light: readonly CutText[] };
/** What an opening is made of. */
export type OpeningEvent = SessionEvent | LightEvent;

export const isLight = (event: OpeningEvent): event is LightEvent => 'light' in event;
/** A light event without its mark, which crosses to a reader beside the events (`OpeningSchema`). */
export function unmarked(event: LightEvent): SessionEvent {
  const bare: Partial<LightEvent> = { ...event };
  delete bare.light;
  return bare as SessionEvent;
}

/** Events as they cross: each in the shape it has everywhere, and the marks beside them, by their place in the list. */
export function marksApart(events: readonly OpeningEvent[]): { events: SessionEvent[]; light: { at: number; cuts: [string, number][] }[] } {
  return {
    events: events.map((event) => (isLight(event) ? unmarked(event) : event)),
    light: events.flatMap((event, at) => (isLight(event) ? [{ at, cuts: event.light.map(([where, length]): [string, number] => [where, length]) }] : [])),
  };
}
/** Events that crossed with their marks beside them, marked again. */
export function marked(events: readonly SessionEvent[], light: readonly { at: number; cuts: readonly CutText[] }[]): OpeningEvent[] {
  const all: OpeningEvent[] = [...events];
  for (const { at, cuts } of light) if (all[at] !== undefined) all[at] = { ...all[at], light: cuts };
  return all;
}

/** The most an opening's events may come to, as JSON. */
export const OPENING_MAX_BYTES = 16 * 1024 * 1024;
// RW10 G13. UTF-8 JSON, including the marks. A page may spend its newest bytes on content.
export const FIRST_ANSWER_BYTES = 384 * 1024;
export const WITNESS_BYTES = 128 * 1024;
export const EARLIER_CONTENT_BYTES = 256 * 1024;
export const SMALLEST_EVENT_BYTES = 2 * 1024;
export const FIRST_ROWS_BYTES = 64 * 1024;
export const FIRST_ANSWER_CAPABILITY = 'rl2.first-answer';
/** One read of the content an opening leaves light, unless its reader asks for a larger one. */
export const CONTENT_STEP = 1024 * 1024;

/**
 * An opening as its reader takes it: one that crossed as a text (`OpeningSchema`'s `text`), with its events and marks
 * read from it. Who passes the text on reads none of it, so its reader is the first to look: the size is held here,
 * before anything is made of it, and the events are the reader's to check against their schema, before any is used.
 * Throws on a text too large, or none.
 */
export function spelled<O extends { text?: unknown }>(opening: O): O {
  if (typeof opening.text !== 'string') return opening;
  const { text, ...rest } = opening;
  if (text.length > OPENING_MAX_BYTES || utf8Length(text) > OPENING_MAX_BYTES) throw new Error(`an opening of ${text.length} characters`);
  return { ...rest, ...marksApart(JSON.parse(text) as OpeningEvent[]) } as unknown as O;
}

/** The kinds an opening leaves out: a request to the plugin surface is dead after 5 s, and no view draws one. */
type LeftOut = 'plugin.ask';
export const isLeftOut = (event: SessionEvent): boolean => event.kind === ('plugin.ask' satisfies LeftOut);

type Rule = 'text' | 'whole' | 'undrawn' | 'framed' | 'call' | 'arrivals' | 'hook answer';
// Whether a type can hold a free text: a plain string or an unknown value, at any depth. A branded id, an enum, a number
// and a flag cannot, so they need no rule.
type HoldsText<T> = unknown extends T ? true : T extends string ? (string extends T ? true : false) : T extends readonly (infer U)[] ? HoldsText<U> : T extends object ? { [K in keyof T]-?: HoldsText<T[K]> }[keyof T] : false;
type Of<K extends EventKind> = Omit<Extract<SessionEvent, { kind: K }>, keyof EventBase | 'kind'>;
type Fields<K extends EventKind> = { [F in keyof Of<K> as true extends HoldsText<Of<K>[F]> ? F : never]-?: Rule };

const RULES: { readonly [K in Exclude<EventKind, LeftOut>]: Fields<K> } = {
  'session.started': { cwd: 'whole', engineVersion: 'whole' },
  'session.init': {
    cwd: 'whole', model: 'whole', tools: 'undrawn', slashCommands: 'undrawn', agents: 'undrawn', skills: 'undrawn', plugins: 'undrawn', mcpServers: 'undrawn', capabilities: 'undrawn',
    engineVersion: 'whole', outputStyle: 'whole',
  },
  'session.state': {},
  'session.commands': { commands: 'undrawn' },
  'turn.started': { origin: 'whole' },
  'turn.ended': { result: 'whole', terminalReason: 'whole', resultText: 'text', permissionDenials: 'text', errors: 'text', origin: 'whole' },
  'command.lifecycle': {},
  'assistant.block.delta': { blockType: 'whole', textDelta: 'whole', thinkingDelta: 'whole', inputJsonDelta: 'whole', toolName: 'whole' }, // a few words; of a finished block, the host keeps the first alone
  'assistant.block.complete': { block: 'text', model: 'whole', error: 'whole' },
  'user.message': { content: 'framed', origin: 'whole', bash: 'text', arrival: 'arrivals' },
  'tool.use': { toolName: 'whole', input: 'call', cwd: 'whole' },
  'tool.safeguard': {},
  'tool.result': { content: 'text', structured: 'text', spillPath: 'whole' },
  'tool.progress': { toolName: 'whole' },
  'tool.summary': { summary: 'text' },
  'hook.started': { hookId: 'whole', hookName: 'whole', hookEvent: 'whole' },
  'hook.finished': { hookId: 'whole', hookName: 'whole', hookEvent: 'whole', stdout: 'hook answer', stderr: 'text' },
  'hook.callback_requested': { callbackId: 'whole', hookEvent: 'whole', input: 'text' },
  'hook.callback_resolved': { callbackId: 'whole', response: 'text' },
  'permission.requested': {
    toolName: 'whole', displayName: 'whole', input: 'text', description: 'text', decisionReasonType: 'whole', suggestions: 'text', blockedPath: 'whole', decisionReason: 'text',
    matchedAskRule: 'text', mcpServer: 'whole',
  },
  'permission.resolved': { message: 'text', updatedInput: 'text', updatedPermissions: 'text' },
  'question.requested': { questions: 'whole' },
  'question.answered': { answers: 'whole' },
  'plan.requested': { plan: 'text', input: 'text' },
  'plan.resolved': { feedback: 'text' },
  'dialog.requested': { dialogKind: 'whole', payload: 'text' },
  'dialog.resolved': { result: 'text' },
  'elicitation.requested': { mcpServerName: 'whole', elicitationId: 'whole', mode: 'whole', payload: 'text' },
  'elicitation.resolved': { content: 'text' },
  'subagent.started': { description: 'whole', subagentType: 'whole', prompt: 'text' },
  'subagent.progress': { description: 'text', lastToolName: 'whole', summary: 'text' },
  'subagent.finished': { summary: 'whole', outputFile: 'whole', reason: 'text' },
  'subagent.message': { text: 'framed', task: 'whole', toolName: 'whole' },
  'task.started': { taskType: 'whole', description: 'whole', workflowName: 'whole' }, // a shell task's is its command, by which one started again is told from one that failed
  'task.updated': { patch: 'whole' },
  'task.notification': { summary: 'whole', outputFile: 'whole', reason: 'text' },
  'tasks.snapshot': { tasks: 'whole' },
  'workflow.progress': { workflowName: 'whole', progress: 'text' },
  'boundary.compaction': { trigger: 'whole' },
  'boundary.reset': { newConversationId: 'whole', trigger: 'whole' },
  'boundary.retraction': { reason: 'text', fallbackModel: 'whole' },
  'boundary.rewind': { prefillText: 'text' },
  'usage.sample': { modelUsage: 'whole' },
  'context.sample': { model: 'whole' },
  'error.raised': { message: 'text', code: 'whole' },
  'api.retry': { error: 'text' },
  'session.reconnect': { reason: 'text' },
  'notice.posted': { text: 'text', key: 'whole' },
  'process.exited': { signal: 'whole', cause: 'whole' },
  'plugin.toast': { plugin: 'whole', text: 'text' },
  'plugin.status': { plugin: 'whole', text: 'whole' }, // the line a plugin shows now
  'plugin.log': { plugin: 'whole', text: 'text' },
  'plugin.invalidate': { event: 'whole', instances: 'whole' },
  'plugin.load_issue': { plugin: 'whole', message: 'whole' }, // told once for each different message
  'plugin.panes': { panes: 'whole', shownId: 'whole', focusedId: 'whole', focusRequestedId: 'whole' },
  'plugin.scroll': { component: 'whole', instanceId: 'whole' },
  'plugin.focus': { component: 'whole', instanceId: 'whole', plugin: 'whole', key: 'whole' },
  'frame.unknown': { frameType: 'whole', subtype: 'whole' },
  'maws.ask.opened': { askId: 'whole', title: 'whole', context: 'whole', questions: 'whole' },
  'maws.ask.answered': { askId: 'whole', answers: 'whole' },
  'maws.ask.cancelled': { askId: 'whole' },
  'maws.delivery.file': { deliverables: 'whole', caption: 'whole' },
  'maws.pane.shown': { target: 'whole', opened: 'whole', error: 'whole' },
  'side.thread.opened': { anchor: 'text' },
  'side.thread.summarised': { text: 'text' },
  'peer.message': { from: 'whole', fromSession: 'whole', fromName: 'whole', fromMode: 'whole', fromPlugin: 'whole', hopChain: 'whole', text: 'text' },
  'maws.delivery.artifact': { artifactId: 'whole', deliverableId: 'whole', title: 'whole' },
  'maws.browser.action': { action: 'whole', tabId: 'whole', target: 'whole', url: 'whole', title: 'whole', deliverableId: 'whole', error: 'whole' },
  'queue.transition': { queueId: 'whole' },
};

/** Whether only lists no view draws are missing from a light event of this kind, which is then as good as whole to one. */
export const isUndrawn = (event: SessionEvent): boolean => event.kind === 'session.init' || event.kind === 'session.commands';

/** The tools whose calls and results are never cut: the question tools under each of their names, and MAWS's delivery. */
const OWN_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', SHEET_TOOL, 'mcp__doperpowers__AskUserQuestion', `mcp__${MAWS_SERVER_NAME}__ask`, `mcp__${MAWS_SERVER_NAME}__${HISTORICAL_SEND_FILE}`]);
export const isOwnTool = (toolName: unknown): boolean => typeof toolName === 'string' && OWN_TOOLS.has(toolName);

// The parts of a call's input that name whom it starts or writes to: a later message's row reads them.
const NAMES: Readonly<Record<string, readonly string[]>> = { Agent: ['description', 'name'], Task: ['description', 'name'], SendMessage: ['to'], MessageAgent: ['to'], SpawnThread: ['name'], SendUserFile: ['files'] /* the paths of what it made, which the summary panel lists */ };

/** How the result of a tool's call is cut; null as any other text is. */
type Answer =
  | 'whole' // of a question or a delivery; of a listing of agents, whom the agents panel names from it; and of a message, which says who got it in lines that can stand anywhere in it
  | 'json' // of MAWS's other tools: JSON, from which later rows take what an artifact is called, so it stays JSON
  | null;
const MESSAGES: ReadonlySet<string> = new Set(['SendMessage', 'MessageAgent', 'SpawnThread']);
const LISTING = 'ListAgents';
export const answerOf = (toolName: string): Answer => (isOwnTool(toolName) || MESSAGES.has(toolName) || toolName === LISTING ? 'whole' : toolName.startsWith(`mcp__${MAWS_SERVER_NAME}__`) ? 'json' : null);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// What the event is about can keep it whole: a call of MAWS's own tools (`calledBy` where only the call's id says so);
// a message that carries an answer or an approval of MAWS's; and the result of a call that left a task running, which
// says where that task's output is.
function keptWhole(event: SessionEvent, calledBy: string | null): boolean {
  switch (event.kind) {
    case 'tool.use':
    case 'permission.requested':
      return isOwnTool(event.toolName);
    case 'permission.resolved':
      return isOwnTool(calledBy);
    case 'tool.result':
      return (calledBy !== null && answerOf(calledBy) === 'whole') || (isRecord(event.structured) && typeof event.structured.backgroundTaskId === 'string');
    case 'assistant.block.complete':
      return event.block.type === 'tool_use' && isOwnTool(event.block.name);
    case 'user.message':
      return event.arrival?.some((entry) => entry.class === 'consent') === true || textsOf(event.content).some((text) => text.includes(ASK_STEER_OPENING));
    default:
      return false;
  }
}

const textsOf = (content: string | readonly { type: string; [key: string]: unknown }[]): string[] =>
  typeof content === 'string' ? [content] : content.flatMap((block) => (typeof block.text === 'string' ? [block.text] : []));

// A text that is a path or a link and nothing else is never cut: half of one names something else. A path may hold spaces;
// longer than these, it is none that a file system or a browser takes.
const isLink = (text: string): boolean => (text.length <= 1024 && /^~?\/[^\n]*$/.test(text)) || (text.length <= 4096 && /^[a-z][a-z\d+.-]*:\/\/\S*$/i.test(text));

/** The head of a text, never ending inside a surrogate pair. */
function headOf(text: string, length: number): string {
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}

type Cut = (text: string) => string; // the text as the light form holds it; the same string where nothing is cut

// A value with every text in it cut by `cut`, and the texts cut noted under their places; `name`, a key whose value stays. The same value where none is cut.
function cutIn(value: unknown, cut: Cut, at: string, cuts: CutText[], name?: string): unknown {
  if (typeof value === 'string') {
    const kept = cut(value);
    if (kept !== value) cuts.push([at, value.length]);
    return kept;
  }
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value) && value.length > 1 && value.every((item) => typeof item === 'string')) return cutList(value as string[], cut, at, cuts);
  let changed: Record<string, unknown> | unknown[] | null = null;
  for (const [key, held] of Object.entries(value)) {
    if (key === name) continue;
    const kept = cutIn(held, cut, `${at}.${key}`, cuts, name);
    if (kept === held) continue;
    changed ??= Array.isArray(value) ? [...(value as unknown[])] : { ...(value as Record<string, unknown>) };
    (changed as Record<string, unknown>)[key] = kept;
  }
  return changed ?? value;
}

// A list of texts (the lines of a patch, the files a search found) is one text in pieces: its first ones, as many as the
// head of their whole.
function cutList(texts: string[], cut: Cut, at: string, cuts: CutText[]): unknown {
  const whole = texts.join('\n');
  const room = cut(whole).length;
  if (room === whole.length) return texts;
  cuts.push([at, whole.length]);
  let used = 0;
  return texts.slice(0, texts.findIndex((text) => (used += text.length + 1) > room + 1));
}

// A JSON text stays JSON, and the texts in it are cut: a hook's answer decides whether it got in the way (`decision`,
// `continue`), and an artifact tool's names the artifact. One that is long even so (an artifact's content in many short
// pieces) keeps what stands near its top.
const json = (cut: Cut): Cut => (text) => {
  if (cut(text) === text) return text;
  if (!text.trimStart().startsWith('{')) return cut(text);
  try {
    const value = cutIn(JSON.parse(text), cut, '', [], 'title');
    const kept = JSON.stringify(value);
    return kept.length <= LARGE_HEAD ? kept : JSON.stringify(topOf(value, 3));
  } catch {
    return cut(text);
  }
};
function topOf(value: unknown, levels: number): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return levels === 0 ? [] : value.map((item) => topOf(item, levels - 1));
  return levels === 0 ? {} : Object.fromEntries(Object.entries(value).map(([key, held]) => [key, topOf(held, levels - 1)]));
}

// The words inside a frame, cut; the frame, whole. A slash command's output is told by its tags alone, so they stay, and
// a person's words that quote some are never cut to what reads as such an output. A text with no frame is cut as any text.
const isTagsAlone = (text: string): boolean => text.includes('<local-command-') && text.replace(LOCAL_COMMAND_TAG, '').trim() === '';
const framed = (cut: Cut, report: Cut): Cut => (text) => {
  if (cut(text) === text) return text;
  if (isTagsAlone(text)) return text.replace(LOCAL_COMMAND_TAG, (_whole, tag: string, words: string) => `<local-command-${tag}>${cut(words)}</local-command-${tag}>`);
  const span = framedWords(text);
  const kept = span === null ? cut(text) : text.slice(0, span.from) + report(text.slice(span.from, span.to)) + text.slice(span.to);
  return isTagsAlone(kept) ? text : kept;
};

function cutCall(toolName: string, input: unknown, cut: Cut, cuts: CutText[]): unknown {
  const names = NAMES[toolName];
  if (names === undefined || !isRecord(input)) return cutIn(input, cut, 'input', cuts);
  const kept = cutIn(Object.fromEntries(Object.entries(input).filter(([key]) => !names.includes(key))), cut, 'input', cuts) as Record<string, unknown>;
  return cuts.length === 0 ? input : Object.fromEntries(Object.keys(input).map((key) => [key, names.includes(key) ? input[key] : kept[key]]));
}

// What came with a message: what a task's end, a schedule or a plugin brought is read; every other entry, an answer and
// a delivery of the question sheet among them, is a fact, one this build does not know included.
const READ_ENTRIES: Readonly<Record<string, string>> = { task: 'detail', schedule: 'prompt', plugin: 'text' };
function cutArrivals(arrival: unknown, cut: Cut, report: Cut, cuts: CutText[]): unknown {
  if (!Array.isArray(arrival)) return arrival;
  let changed: unknown[] | null = null;
  arrival.forEach((entry: Record<string, unknown>, n) => {
    const field = READ_ENTRIES[String(entry.class)];
    if (field === undefined) return;
    const kept = cutIn(entry[field], field === 'detail' ? report : cut, `arrival.${n}.${field}`, cuts);
    if (kept !== entry[field]) (changed ??= [...(arrival as unknown[])])[n] = { ...entry, [field]: kept };
  });
  return changed ?? arrival;
}

/**
 * The event's light form: its texts cut to `head`, each cut noted in `light`; the event itself, the same object, where
 * nothing in it is long. `calledBy` is the tool of the call that a result or a permission's answer belongs to, which the
 * event itself does not say (`answerOf` has the tools it matters for). The heads share the memory of the whole texts, as any slice does.
 */
export function lightOf(event: SessionEvent, { calledBy = null, head = LIGHT_HEAD }: { calledBy?: string | null; head?: number } = {}): OpeningEvent {
  if (isLeftOut(event) || keptWhole(event, calledBy)) return event;
  const cutTo = (length: number): Cut => (text) => (text.length <= length || isLink(text) ? text : headOf(text, length));
  const cut = cutTo(head);
  const report = cutTo(Math.max(head, REPORT_HEAD));
  const cuts: CutText[] = [];
  const changed: Record<string, unknown> = {};
  const fields = event as unknown as Record<string, unknown>;
  for (const [field, rule] of Object.entries(RULES[event.kind as Exclude<EventKind, LeftOut>] as Record<string, Rule>)) {
    if (rule === 'whole' || fields[field] === undefined) continue;
    if (rule === 'undrawn') {
      const list = fields[field] as readonly unknown[];
      if (list.length === 0) continue;
      changed[field] = [];
      cuts.push([field, list.length]);
      continue;
    }
    const kept =
      rule === 'arrivals' ? cutArrivals(fields[field], cut, report, cuts)
      : event.kind === 'tool.use' && rule === 'call' ? cutCall(event.toolName, event.input, cut, cuts)
      : cutIn(fields[field], rule === 'framed' ? framed(cut, report) : rule === 'hook answer' || (event.kind === 'tool.result' && calledBy !== null && answerOf(calledBy) === 'json') ? json(cut) : cut, field, cuts);
    if (kept !== fields[field]) changed[field] = kept;
  }
  return cuts.length === 0 ? event : ({ ...event, ...changed, light: cuts } as LightEvent);
}

/**
 * The last resort for one event that otherwise stops a page. Keep scalar identities and
 * the typed shell. An entire list that doesn't fit (including a list of references) has
 * a cut at its own key, never a prefix that looks complete. No scalar id is abbreviated:
 * null means even the identities alone don't fit, and the page counts an omission.
 */
export function smallestOf(event: OpeningEvent): OpeningEvent | null {
  const fits = (e: OpeningEvent) => utf8Length(JSON.stringify(marksApart([e]))) <= SMALLEST_EVENT_BYTES;
  if (fits(event)) return event;
  const base = isLight(event) ? unmarked(event) : event;
  const fields = { ...base } as Record<string, unknown>;
  const cuts = new Map(isLight(event) ? event.light : []);
  const replace = (key: string, value: unknown) => {
    const was = fields[key];
    if (was === undefined || was === null || was === value) return;
    const length = typeof was === 'string' || Array.isArray(was) ? was.length : JSON.stringify(was).length;
    if (!length) return;
    for (const at of cuts.keys()) if (at.startsWith(key + '.')) cuts.delete(at);
    cuts.set(key, cuts.get(key) ?? length);
    fields[key] = value;
  };
  const answer = (): LightEvent => ({ ...base, ...fields, light: [...cuts] }) as LightEvent;
  // Shorten nested words first: losing a report's prose must not also lose
  // the task, a question or a delivery. An unbounded array or opaque input is
  // left for the whole-field fallback rather than making a mark per element.
  let remaining = 256;
  const shorten = (value: unknown, key: string, at: string): unknown => {
    if (remaining-- <= 0 || /(?:Id|Ids|Uuid|Uuids|^id|^keys|^call|^at|^kind|^name|^toolName|^plugin|^subject)$/.test(key)) return value;
    if (typeof value === 'string' && value.length > 96) {
      cuts.set(at, cuts.get(at) ?? value.length);
      return headOf(value, 96);
    }
    if (Array.isArray(value)) return value.length > remaining ? value : value.map((v, n) => shorten(v, key, at + '.' + n));
    if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v, k, at + '.' + k)]));
    return value;
  };
  for (const [key, value] of Object.entries(fields)) fields[key] = shorten(value, key, key);
  if (cuts.size && fits(answer())) return answer();
  for (const key of ['input', 'updatedInput', 'structured', 'response', 'payload', 'progress', 'modelUsage', 'answers', 'result']) {
    if (typeof fields[key] === 'object') replace(key, Array.isArray(fields[key]) ? [] : {});
  }
  if (base.kind === 'elicitation.resolved') replace('content', Array.isArray(base.content) ? [] : {});
  if (base.kind === 'assistant.block.complete') {
    const { type, id, name } = base.block;
    replace('block', { type, ...(id !== undefined && { id }), ...(name !== undefined && { name }) });
  }
  if (base.kind === 'task.updated') replace('patch', { status: base.patch.status });
  if (base.kind === 'user.message' && base.bash !== null) replace('bash', null);
  if (base.kind === 'maws.pane.shown') replace('opened', null);
  if (cuts.size && fits(answer())) return answer();
  for (const [key, value] of Object.entries(fields)) if (Array.isArray(value) && value.length > 0) replace(key, []);
  return cuts.size && fits(answer()) ? answer() : null;
}
