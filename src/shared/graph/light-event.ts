// The light form of a session's event (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "Cut by weight"):
// the event with its long texts cut to a head, so that an opening can carry every event of a launch. The host makes it
// and a reader takes it, through the same reducers as a whole event, so what the reader works out about the present
// must not change with it. That is held by `src/engine-host/light-launch.test.ts`, over generated launches.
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
// `RULES` says it for every kind and every field that can hold a free text. A new kind, or a new field, does not compile
// until it is given a rule.
import { ASK_STEER_OPENING } from '../maws/ask';
import { HISTORICAL_SEND_FILE } from '../maws/send-file';
import { MAWS_SERVER_NAME } from '../maws/tools';
import { SHEET_TOOL } from '../sheet/form';
import { framedWords } from '../engine/peer-envelope';
import type { EventBase, EventKind, SessionEvent } from './events';

/** How long the head of a cut text is, in UTF-16 units. */
export const LIGHT_HEAD = 256;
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

/** The kinds an opening leaves out: a request to the plugin surface is dead after 5 s, and no view draws one. */
type LeftOut = 'plugin.ask';
export const isLeftOut = (event: SessionEvent): boolean => event.kind === ('plugin.ask' satisfies LeftOut);

type Rule = 'text' | 'whole' | 'undrawn' | 'framed' | 'arrivals' | 'hook answer';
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
  'tool.use': { toolName: 'whole', input: 'text', cwd: 'whole' },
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
  'subagent.started': { description: 'text', subagentType: 'whole', prompt: 'text' },
  'subagent.progress': { description: 'text', lastToolName: 'whole', summary: 'text' },
  'subagent.finished': { summary: 'whole', outputFile: 'whole', reason: 'text' },
  'subagent.message': { text: 'framed', task: 'whole', toolName: 'whole' },
  'task.started': { taskType: 'whole', description: 'text', workflowName: 'whole' },
  'task.updated': { patch: 'text' },
  'task.notification': { summary: 'whole', outputFile: 'whole', reason: 'text' },
  'tasks.snapshot': { tasks: 'text' },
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
  'maws.pane.shown': { pane: 'whole', target: 'whole', error: 'whole' },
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

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// What the event is about can keep it whole: a call of MAWS's own tools (`ofOwnCall` where only the call's id says so);
// a message that carries an answer or an approval of MAWS's; and the result of a call that left a task running, which
// says where that task's output is.
function keptWhole(event: SessionEvent, ofOwnCall: boolean): boolean {
  switch (event.kind) {
    case 'tool.use':
    case 'permission.requested':
      return isOwnTool(event.toolName);
    case 'permission.resolved':
      return ofOwnCall;
    case 'tool.result':
      return ofOwnCall || (isRecord(event.structured) && typeof event.structured.backgroundTaskId === 'string');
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

// A value with every text in it cut by `cut`, and the texts cut noted under their places. The same value where none is.
function cutIn(value: unknown, cut: Cut, at: string, cuts: CutText[]): unknown {
  if (typeof value === 'string') {
    const kept = cut(value);
    if (kept !== value) cuts.push([at, value.length]);
    return kept;
  }
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value) && value.length > 1 && value.every((item) => typeof item === 'string')) return cutList(value as string[], cut, at, cuts);
  let changed: Record<string, unknown> | unknown[] | null = null;
  for (const [key, held] of Object.entries(value)) {
    const kept = cutIn(held, cut, `${at}.${key}`, cuts);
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

// What a hook answered as JSON decides whether it got in the way (`decision`, `continue`), so its answer stays JSON and
// the texts in it are cut.
function hookAnswer(cut: Cut): Cut {
  return (stdout) => {
    if (cut(stdout) === stdout) return stdout;
    if (!stdout.trimStart().startsWith('{')) return cut(stdout);
    try {
      return JSON.stringify(cutIn(JSON.parse(stdout), cut, '', []));
    } catch {
      return cut(stdout);
    }
  };
}

// The words inside a frame, cut; the frame, whole. A text with no frame is cut as any text.
const framed = (cut: Cut): Cut => (text) => {
  if (cut(text) === text) return text;
  const span = framedWords(text);
  return span === null ? cut(text) : text.slice(0, span.from) + cut(text.slice(span.from, span.to)) + text.slice(span.to);
};

// What came with a message: what a task's end, a schedule or a plugin brought is read; every other entry, an answer and
// a delivery of the question sheet among them, is a fact, one this build does not know included.
const READ_ENTRIES: Readonly<Record<string, string>> = { task: 'detail', schedule: 'prompt', plugin: 'text' };
function cutArrivals(arrival: unknown, cut: Cut, cuts: CutText[]): unknown {
  if (!Array.isArray(arrival)) return arrival;
  let changed: unknown[] | null = null;
  arrival.forEach((entry: Record<string, unknown>, n) => {
    const field = READ_ENTRIES[String(entry.class)];
    if (field === undefined) return;
    const kept = cutIn(entry[field], cut, `arrival.${n}.${field}`, cuts);
    if (kept !== entry[field]) (changed ??= [...(arrival as unknown[])])[n] = { ...entry, [field]: kept };
  });
  return changed ?? arrival;
}

/**
 * The event's light form: its texts cut to `head`, each cut noted in `light`; the event itself, the same object, where
 * nothing in it is long. `ofOwnCall` says that a result or a permission's answer is of a call of MAWS's own tools, which
 * its call's id alone tells (`isOwnTool` of the call). The heads share the memory of the whole texts, as any slice does.
 */
export function lightOf(event: SessionEvent, { ofOwnCall = false, head = LIGHT_HEAD }: { ofOwnCall?: boolean; head?: number } = {}): OpeningEvent {
  if (isLeftOut(event) || keptWhole(event, ofOwnCall)) return event;
  const cut: Cut = (text) => (text.length <= head || isLink(text) ? text : headOf(text, head));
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
    const kept = rule === 'arrivals' ? cutArrivals(fields[field], cut, cuts) : cutIn(fields[field], rule === 'framed' ? framed(cut) : rule === 'hook answer' ? hookAnswer(cut) : cut, field, cuts);
    if (kept !== fields[field]) changed[field] = kept;
  }
  return cuts.length === 0 ? event : ({ ...event, ...changed, light: cuts } as LightEvent);
}
