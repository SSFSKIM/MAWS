// What a session of another machine may leave on this Mac's disk (RW5's saved copy; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md, "What a copy holds", whose tables this is; the owner's decision it follows: the parent
// spec's "Recent sessions on a trusted Mac"): the conversation, what the person and the agent wrote to each other, with
// enough of what stood between to draw the rows where they were. Never what a tool was given or gave, a file, a picture,
// a terminal's or a page's text, another session's words, or an agent's own transcript.
//
// `savedOf` is an allow-list. It makes the event it returns from nothing, field by field, and a string gets in only through
// one of the four rules below; what no line names is not there to be forgotten. A kind of event with no line doesn't
// compile, and one this build doesn't know is left out. An event is saved whole or, where an id or a needed field isn't
// what it should be, not at all.
import { answerEnvelopeOf } from '../engine/persons-message';
import { ownWordsOf } from '../engine/arrival';
import { WEB_FETCH_TOOLS } from '../engine/web-fetch';
import { linkedReadOf } from '../maws/linked-read';
import { isMessageTool } from '../owner/message-call';
import { slashCommandLine } from '../wire/local-command';
import { ANCHOR_TAG_OPENING, anchorLead, FRAMING_LINE, parseTag, readAnchoredMessage, readQuote, type MessageComment } from '../anchor/message';
import { quotesGrant } from '../engine/grant';
import { RELAY_CONTINUE, RELAY_OPENINGS } from '../maws/relay-text';
import type { ContentBlock, EventKind, EventPayload, Question, SessionEvent } from '../graph/events';

/** The most a copy holds, as UTF-8 JSON: the newest of the conversation. */
export const SAVED_BYTES = 256 * 1024;
/** The most of one text a copy holds, in UTF-16 units. */
export const SAVED_TEXT = 64 * 1024;
/** The longest name, path or description. */
export const SAVED_LINE = 256;
/** What stands in the place of words that aren't saved. */
export const NOT_SAVED = 'Not saved on this Mac';
/** What stands for the name of a tool no line below names: the row reads "Used a tool". */
export const SAVED_TOOL = 'a tool';

// ---- The rules for a string

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name, a path, a description: one line, not long; else null. */
export const line = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value.length <= SAVED_LINE && !/[\n\r]/.test(value) ? value : null);

const ID = /^[\w:.@+/=#-]{1,200}$/; // `#`: an event read from a transcript, the second of its record and on
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

/** Where something was taken out, while a text is read: a block of code it stood in is one of more than its line. */
const GONE = '\uE000';

/** A line that opens or closes a block of code, whatever list or quote it stands in. */
const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$/;
/** The most lines a person types with no blank one between them, as this takes it; more were pasted. */
const TYPED_LINES = 10;
const leftOut = (lines: number): string => `*${lines.toLocaleString('en-US')} lines not saved on this Mac*`;

/**
 * A text without the blocks of code quoted in it, where a reply has its files, diffs and output. One of a single line stays:
 * a command, a name. One that is never closed takes the rest with it. `instead` stands for one of so many lines.
 */
export function unquoted(text: string, instead: (lines: number) => string = leftOut): string {
  if (!/`{3}|~{3}/.test(text)) return text;
  const out: string[] = [];
  let mark = '';
  let block: string[] = [];
  const end = (closed: boolean) => {
    const inside = block.slice(1, closed ? -1 : undefined).filter((one) => one.trim() !== '');
    out.push(...(inside.length > 1 || inside.some((one) => one.includes(GONE)) ? ['', instead(inside.length), ''] : block));
    [mark, block] = ['', []];
  };
  for (const one of text.split('\n')) {
    const [, fence, rest = ''] = FENCE.exec(one) ?? [];
    if (mark !== '') {
      block.push(one);
      if (fence?.startsWith(mark) === true && rest.trim() === '') end(true);
    } else if (fence !== undefined && !(fence.startsWith('`') && rest.includes('`'))) [mark, block] = [fence, [one]];
    else out.push(one);
  }
  if (mark !== '') end(false);
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

const CUT = 64; // room for what is said of the rest
/** What somebody wrote, whole up to a bound and then its beginning, with how much is missing said in it. */
export function words(given: unknown): string {
  if (typeof given !== 'string') return '';
  const value = unquoted(given);
  if (value.length <= SAVED_TEXT) return value;
  const end = SAVED_TEXT - CUT;
  const last = value.charCodeAt(end - 1);
  const head = value.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
  return `${head}\n\n… ${(value.length - head.length).toLocaleString('en-US')} more characters, not saved on this Mac`;
}

// ---- A person's own message

/** What of a message isn't saved, as the chip in its place says it. */
const CHIPS = {
  picture: 'A picture · not saved on this Mac', attachment: 'An attachment · not saved on this Mac', artifact: 'An artifact · not saved on this Mac',
  subject: 'What the comment is on · not saved on this Mac', approval: 'An approval · not saved on this Mac', added: 'Pasted or added text · not saved on this Mac',
} as const;
const chip = (what: keyof typeof CHIPS): ContentBlock => ({ type: 'document', title: CHIPS[what] });
const isChip = (block: ContentBlock): boolean => block.type === 'document' && Object.values(CHIPS).includes(block.title as never);
const TAG = /<([A-Za-z][\w-]*)(?=[\s/>])/g;

/**
 * A text without what stands in a tag, a `GONE` in each one's place. Whatever MAWS, the engine or a tool of the person's
 * puts into a message of theirs (a pasted block, a selection, a comment's anchor, a command's output, a reminder) stands in
 * one, named with `_` or `-` or at the start of a line; so by its shape, not by a list of names. One that is never closed
 * takes the rest with it.
 */
function untagged(text: string): string {
  let out = '';
  let from = 0;
  TAG.lastIndex = 0;
  for (let tag = TAG.exec(text); tag !== null; tag = TAG.exec(text)) {
    const name = tag[1]!;
    if (!/[_-]/.test(name) && tag.index > 0 && !/[\n\r]\s*$/.test(text.slice(Math.max(0, tag.index - 64), tag.index))) continue;
    const opened = text.indexOf('>', tag.index);
    const alone = opened > 0 && text[opened - 1] === '/';
    const close = alone || opened < 0 ? -1 : text.indexOf(`</${name}`, opened);
    const closed = close < 0 ? -1 : text.indexOf('>', close);
    const end = opened < 0 ? text.length : alone ? opened + 1 : closed < 0 ? text.length : closed + 1;
    out += `${text.slice(from, tag.index)}${GONE}`;
    from = end;
    TAG.lastIndex = end;
    if (end >= text.length) break;
  }
  return out + text.slice(from);
}

/**
 * The words somebody typed, out of a text that is theirs: without what stands in a tag, a block of code, and a run of
 * lines longer than anybody types (pasted as if typed, it has no tag). Read until nothing more goes, so that what was
 * saved is saved again as it is.
 */
export function typedWords(text: string): { text: string; cut: boolean } {
  for (let now = text.replaceAll(GONE, ''); ; ) {
    const runs = unquoted(untagged(now), () => GONE).split(/\n(?:[ \t]*\n)+/).map((run) => (run.trim().split('\n').length > TYPED_LINES ? GONE : run));
    const next = runs.join('\n\n');
    if (!next.includes(GONE)) return { text: now, cut: now !== text };
    now = next.replaceAll(GONE, '').replace(/\n{3,}/g, '\n\n').trim();
  }
}

/** A comment's words, without the line of a file that earlier builds quoted above them with no tag around it. */
function ownComment({ anchor, text }: Pick<MessageComment, 'anchor' | 'text'>): string {
  const quote = readQuote(anchor, text, []);
  return quote === null ? text : text.slice(quote[1]).trim();
}

/** The words around and in the comments of a text that has some: MAWS's lead and tag of each name a page or a file. Null where one can't be read. */
function ownOfComments(text: string): string | null {
  const read = readAnchoredMessage(text);
  if (read !== null && read.destination !== null) return read.comments.map(ownComment).join('\n\n');
  // sent on beside another message, so no form of MAWS's as a whole
  const own: string[] = [];
  let lines: string[] = [];
  for (const one of text.split('\n')) {
    if (!one.startsWith(ANCHOR_TAG_OPENING)) {
      lines.push(one);
      continue;
    }
    const anchor = parseTag(one);
    if (anchor === null) return null;
    const leads = [anchorLead(anchor, false), anchorLead(anchor, true)];
    const lead = lines.findLastIndex((line) => leads.includes(line));
    const before = lines.slice(0, Math.max(0, lead)).filter((line) => !FRAMING_LINE.test(line));
    own.push(...before, ownComment({ anchor, text: lines.slice(lead + 1).filter((line) => !line.startsWith('Comment on "')).join('\n').trim() })); // a lead of older words is no line of theirs
    lines = [];
  }
  return [...own, ...lines].join('\n').trim();
}

/** The person's own words in one text of a message of theirs, and which of `CHIPS` stand for the rest. */
function ownOf(text: string): { text: string; chips: (keyof typeof CHIPS)[] } {
  const chips: (keyof typeof CHIPS)[] = [];
  const own = slashCommandLine(text) ?? ownWordsOf(text);
  const words = own.includes(ANCHOR_TAG_OPENING) ? ownOfComments(own) : own;
  if (words !== own) chips.push('subject');
  // MAWS's own sentences: an approval quotes the whole command, a relay names another session and its address
  const lines = (words ?? '').split('\n').map((line) => (RELAY_OPENINGS.some((opening) => line.startsWith(opening)) && line.includes(RELAY_CONTINUE) ? line.slice(line.indexOf(RELAY_CONTINUE) + RELAY_CONTINUE.length) : line));
  const typed = typedWords(lines.filter((line) => !quotesGrant(line)).join('\n'));
  if (lines.some((line) => quotesGrant(line))) chips.push('approval');
  if (typed.cut) chips.push('added');
  return { text: typed.text, chips };
}

/** The words of a person's message, and a chip for each thing in it that isn't saved; null for one that is no message of theirs to read. */
function personsContent(content: string | ContentBlock[]): ContentBlock[] | null {
  if (answerEnvelopeOf(content) !== null) return null; // an answer in MAWS's own form, whose question's row says it
  const texts: string[] = [];
  const chips: ContentBlock[] = [];
  for (const block of typeof content === 'string' ? [{ type: 'text', text: content }] : content) {
    if (isChip(block)) chips.push({ type: 'document', title: block.title });
    else if (block.type !== 'text' || typeof block.text !== 'string') chips.push(chip(block.type === 'image' ? 'picture' : 'attachment'));
    else if (linkedReadOf(block.text) !== null) chips.push(chip('artifact'));
    else texts.push(block.text);
  }
  const own = texts.map(ownOf);
  const text = words(own.map((one) => one.text).filter((one) => one.trim() !== '').join('\n\n'));
  chips.push(...[...new Set(own.flatMap((one) => one.chips))].map(chip));
  const said: ContentBlock[] = text === '' ? [] : [{ type: 'text', text }];
  return said.length + chips.length === 0 ? null : [...said, ...chips];
}

// ---- A call's input, by its tool

type Input = Record<string, unknown>;
const lines = (...names: string[]) => (input: Input): Input => Object.fromEntries(names.flatMap((name) => (line(input[name]) === null ? [] : [[name, input[name]]])));
const NOTHING = (): Input => ({});
const TOOLS: Readonly<Record<string, (input: Input) => Input>> = {
  Read: lines('file_path'), Edit: lines('file_path'), MultiEdit: lines('file_path'), Write: lines('file_path'),
  NotebookRead: lines('notebook_path'), NotebookEdit: lines('notebook_path'), LS: lines('path'), Glob: lines('path'), Grep: lines('path'),
  Bash: lines('description'), ...Object.fromEntries([...WEB_FETCH_TOOLS, 'WebSearch', 'TodoWrite'].map((name) => [name, NOTHING])),
  Agent: lines('description', 'subagent_type', 'name'), Task: lines('description', 'subagent_type', 'name'),
  Skill: lines('skill'),
  ExitPlanMode: (input) => ({ plan: words(input.plan) }),
  AskUserQuestion: (input) => ({ questions: Array.isArray(input.questions) ? questionsOf(input.questions) : [] }),
};
function callOf(toolName: unknown, input: unknown): { toolName: string; input: Input } {
  const given = isRecord(input) ? input : {};
  if (isMessageTool(toolName)) return { toolName: toolName as string, input: { text: words(given.text) } };
  if (typeof toolName !== 'string' || !Object.hasOwn(TOOLS, toolName)) return { toolName: SAVED_TOOL, input: {} };
  return { toolName, input: TOOLS[toolName]!(given) };
}

function questionsOf(questions: readonly unknown[]): Question[] {
  return questions.filter(isRecord).map((q) => ({
    question: words(q.question), header: line(q.header) ?? '', multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? q.options : []).filter(isRecord).map((option) => ({ label: words(option.label), description: typeof option.description === 'string' ? words(option.description) : null, preview: null })),
  }));
}
/** What the person answered, by the question's words. */
const answersOf = (answers: unknown): Record<string, string> => (isRecord(answers) ? Object.fromEntries(Object.entries(answers).flatMap(([question, answer]) => (typeof answer === 'string' ? [[words(question), words(answer)]] : []))) : {});
/** That the call only started an agent, which works on; nothing of what it said. */
function launchIn({ structured, content }: Extract<SessionEvent, { kind: 'tool.result' }>): { status: 'async_launched' } | null {
  const said = isRecord(structured) && (structured.isAsync === true || structured.status === 'async_launched');
  const text = typeof content === 'string' ? content : content.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []))[0];
  return said || /^(?:Async agent|Workflow) launched/i.test((text ?? '').trimStart()) ? { status: 'async_launched' } : null;
}
/** What a question's result says, as a transcript has it: the answers to what it names as asked, and nothing else of that shape. */
function answeredIn(structured: unknown): Record<string, unknown> | null {
  if (!isRecord(structured) || !Array.isArray(structured.questions)) return null;
  const questions = questionsOf(structured.questions).filter(({ question }) => question !== '');
  const answers = Object.entries(answersOf(structured.answers)).filter(([asked]) => questions.some(({ question }) => question === asked));
  return answers.length === 0 ? null : { questions, answers: Object.fromEntries(answers) };
}

// ---- Every kind of event

type Payload<K extends EventKind> = Omit<Extract<EventPayload, { kind: K }>, 'kind'>;
type Of<K extends EventKind> = Extract<SessionEvent, { kind: K }>;
const LEFT_OUT = () => null;
const idOr = <T extends string>(value: T | null): T | null => (isId(value) ? value : null);

const EVENTS: { readonly [K in EventKind]: (event: Of<K>) => Payload<K> | null } = {
  'user.message'(event) {
    if (event.isSynthetic || event.bash !== null || event.arrival?.some((entry) => entry.class !== 'consent') === true) return null;
    if (event.origin !== null && event.origin !== 'human') return null;
    const content = personsContent(event.content);
    return content === null ? null : { messageUuid: idOr(event.messageUuid), content, isReplay: event.isReplay, isSynthetic: false, origin: event.origin, bash: null, ...(event.joined !== undefined && { joined: event.joined.filter(isId) }) };
  },
  'assistant.block.complete'(event) {
    const { block } = event;
    if (block.type !== 'text' || event.isApiErrorMessage === true || !isId(event.apiMessageId) || !isId(event.messageUuid)) return null; // a call is its `tool.use`
    return {
      messageUuid: event.messageUuid, apiMessageId: event.apiMessageId, blockIndex: event.blockIndex, block: { type: 'text', text: words(block.text) }, model: line(event.model) ?? '',
      supersedes: event.supersedes.filter(isId), aborted: event.aborted, userMessageUuids: event.userMessageUuids.filter(isId),
    };
  },
  'tool.use': (event) => (isId(event.toolUseId) ? { toolUseId: event.toolUseId, ...callOf(event.toolName, event.input), apiMessageId: idOr(event.apiMessageId), messageUuid: idOr(event.messageUuid) } : null),
  'tool.result'(event) {
    if (!isId(event.toolUseId)) return null;
    const answers = answeredIn(event.structured);
    return { toolUseId: event.toolUseId, content: '', isError: event.isError, structured: answers ?? launchIn(event), spillPath: null, denial: event.denial, safeguard: event.safeguard, messageUuid: idOr(event.messageUuid) };
  },
  'question.requested': LEFT_OUT, // its call has the questions
  'question.answered': (event) => (isId(event.toolUseId) && isId(event.requestId) ? { requestId: event.requestId, toolUseId: event.toolUseId, answers: answersOf(event.answers) } : null),
  'plan.requested': LEFT_OUT, // its call has the plan
  'plan.resolved': (event) => (isId(event.toolUseId) && isId(event.requestId) ? { requestId: event.requestId, toolUseId: event.toolUseId, outcome: event.outcome, feedback: event.feedback === null ? null : words(event.feedback) } : null),
  'turn.started': (event) => ({ userMessageUuid: idOr(event.userMessageUuid), origin: line(event.origin) }),
  'turn.ended': ({ result, isError, terminalReason, durationMs, numTurns, costUsd, usage, userMessageUuids, origin, resultIndex, isEchoReceipt, endedForMessage }) => ({
    result: line(result) ?? '', isError, terminalReason: line(terminalReason), resultText: null, durationMs, numTurns, costUsd,
    usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cacheReadInputTokens: usage.cacheReadInputTokens, cacheCreationInputTokens: usage.cacheCreationInputTokens, thinkingTokens: usage.thinkingTokens },
    permissionDenials: [], errors: [], userMessageUuids: userMessageUuids.filter(isId), origin: line(origin), resultIndex, isEchoReceipt, ...(endedForMessage === true && { endedForMessage }),
  }),
  'subagent.started': (event) => (isId(event.taskId) ? { taskId: event.taskId, toolUseId: idOr(event.toolUseId), description: line(event.description) ?? 'An agent', subagentType: line(event.subagentType), isBackground: event.isBackground, spawnDepth: event.spawnDepth, prompt: null } : null),
  'subagent.finished': (event) => (isId(event.taskId) ? { taskId: event.taskId, status: event.status, summary: null, outputFile: null, reason: null } : null),
  'boundary.compaction': (event) => ({ trigger: line(event.trigger) ?? '', preTokens: event.preTokens, postTokens: event.postTokens, logicalParentUuid: idOr(event.logicalParentUuid), historical: event.historical }),
  'boundary.reset': (event) => (isId(event.newConversationId) ? { newConversationId: event.newConversationId, trigger: line(event.trigger) } : null),
  'boundary.retraction': (event) => ({ retractedMessageUuids: event.retractedMessageUuids.filter(isId), reason: '', fallbackModel: line(event.fallbackModel) }),
  'boundary.rewind': (event) => (isId(event.targetMessageUuid) ? { targetMessageUuid: event.targetMessageUuid, precedingAssistantUuid: idOr(event.precedingAssistantUuid), prefillText: null } : null),
  // another session's words may be another person's, and so may its name
  'peer.message': (event) => ({ messageUuid: idOr(event.messageUuid), from: 'another session', fromSession: null, fromName: null, fromMode: null, fromPlugin: null, hopChain: [], text: NOT_SAVED, midTurn: event.midTurn, lineage: event.lineage, replyable: false }),
  'command.lifecycle': (event) => (isId(event.commandUuid) ? { commandUuid: event.commandUuid, state: event.state } : null),
  'queue.transition': (event) => ({ action: event.action, queueId: idOr(event.queueId), messageUuid: idOr(event.messageUuid), reason: event.reason }),
  'process.exited': (event) => ({ code: event.code, signal: line(event.signal), reason: event.reason, lostAttentionCount: 0, budget: null }),
  'session.started': LEFT_OUT, 'session.init': LEFT_OUT, 'session.state': LEFT_OUT, 'session.commands': LEFT_OUT, 'assistant.block.delta': LEFT_OUT,
  'tool.safeguard': LEFT_OUT, 'tool.progress': LEFT_OUT, 'tool.summary': LEFT_OUT, 'hook.started': LEFT_OUT, 'hook.finished': LEFT_OUT, 'hook.callback_requested': LEFT_OUT, 'hook.callback_resolved': LEFT_OUT,
  'permission.requested': LEFT_OUT, 'permission.resolved': LEFT_OUT, 'dialog.requested': LEFT_OUT, 'dialog.resolved': LEFT_OUT, 'elicitation.requested': LEFT_OUT, 'elicitation.resolved': LEFT_OUT,
  'subagent.progress': LEFT_OUT, 'subagent.message': LEFT_OUT, 'task.started': LEFT_OUT, 'task.updated': LEFT_OUT, 'task.notification': LEFT_OUT, 'tasks.snapshot': LEFT_OUT, 'workflow.progress': LEFT_OUT,
  'usage.sample': LEFT_OUT, 'context.sample': LEFT_OUT, 'error.raised': LEFT_OUT, 'api.retry': LEFT_OUT, 'session.reconnect': LEFT_OUT, 'notice.posted': LEFT_OUT,
  'plugin.toast': LEFT_OUT, 'plugin.status': LEFT_OUT, 'plugin.log': LEFT_OUT, 'plugin.invalidate': LEFT_OUT, 'plugin.load_issue': LEFT_OUT, 'plugin.panes': LEFT_OUT, 'plugin.scroll': LEFT_OUT, 'plugin.focus': LEFT_OUT, 'plugin.ask': LEFT_OUT,
  'frame.unknown': LEFT_OUT, 'maws.ask.opened': LEFT_OUT, 'maws.ask.answered': LEFT_OUT, 'maws.ask.cancelled': LEFT_OUT, 'maws.delivery.file': LEFT_OUT, 'maws.pane.shown': LEFT_OUT, 'maws.delivery.artifact': LEFT_OUT, 'maws.browser.action': LEFT_OUT,
  'side.thread.opened': LEFT_OUT, 'side.thread.summarised': LEFT_OUT,
};

/** What of an event may be on this Mac's disk, as an event the window draws; null for none of it. */
export function savedOf(event: SessionEvent): SessionEvent | null {
  if (event.agentId !== null || event.parentToolUseId !== null || !isId(event.id) || !isId(event.sessionId)) return null; // an agent's own transcript is none of the conversation
  const at = Date.parse(event.at);
  if (!Number.isFinite(at) || !Object.hasOwn(EVENTS, event.kind)) return null;
  const payload = (EVENTS[event.kind] as (event: SessionEvent) => object | null)(event);
  return payload === null ? null : ({ id: event.id, sessionId: event.sessionId, at: new Date(at).toISOString(), seq: event.seq, agentId: null, parentToolUseId: null, kind: event.kind, ...payload } as SessionEvent);
}

/**
 * What of a conversation may be on this Mac's disk: `savedOf` over each event, and what no event says of itself. A question's
 * answers come in its call's result, which has them by a shape any tool's can have; so only with that call here.
 */
export function savedAll(events: readonly unknown[]): SessionEvent[] {
  const saved = events.flatMap((event) => {
    try {
      return savedOf(event as SessionEvent) ?? [];
    } catch {
      return []; // of no event's shape
    }
  });
  const asked = new Map(saved.flatMap((event) => (event.kind === 'tool.use' && event.toolName === 'AskUserQuestion' ? [[event.toolUseId, new Set((event.input as { questions: Question[] }).questions.map(({ question }) => question))] as const] : [])));
  return saved.map((event) => {
    if (event.kind !== 'tool.result' || event.structured === null || !('answers' in (event.structured as object))) return event;
    const answers = Object.entries((event.structured as { answers: Record<string, string> }).answers).filter(([question]) => asked.get(event.toolUseId)?.has(question) === true);
    return { ...event, structured: answers.length === 0 ? null : { questions: (event.structured as { questions: Question[] }).questions.filter(({ question }) => asked.get(event.toolUseId)!.has(question)), answers: Object.fromEntries(answers) } };
  });
}
