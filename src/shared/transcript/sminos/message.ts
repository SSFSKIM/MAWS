// MessageAgent's call and its result: each recipient with what became of the message. The result is `sminos say`'s lines
// (`<alias>: <outcome>`, opened by the tag where that names the recipient otherwise: `@4f2a91c0 → planner: sent`), one
// SendMessage answer (JSON) for each of the session's own agents, and `failed: …` / `failed or uncertain: …`. For a session
// on another machine those lines prove that the message is in this machine's log, and nothing of the way from there. Pure.
import { fateWords, someWords, type FateStep, type FateWhy } from '@shared/sessions/fate';
import { parseAddress, type Address } from './address';
import { endUnknown, plain, reason, record, words, type ToolText } from './text';

/**
 * `sent`: given to the recipient on this machine. `kept`: written on this machine, which is all that is known of a message to
 * another. `waiting`: owed to it here, and handed over with no act of anyone's. `held`: it waits on something of the recipient's.
 */
export type Delivery = 'sent' | 'kept' | 'waiting' | 'held' | 'failed' | 'unknown';

/** The step of a message's way each of them proves (@shared/sessions/fate). */
export const STEP_OF: Readonly<Record<Delivery, FateStep>> = { sent: 'handed', kept: 'kept', waiting: 'there', held: 'held', failed: 'undelivered', unknown: 'unknown' };

export interface SentTo {
  address: Address;
  name: string | null; // the name the result gives a session addressed by its id
  delivery: Delivery;
  why: string | null; // words for a failed or held one, for an unknown one the result speaks of, and what else is said of one kept or waiting
  machine: string | null; // the recipient's, where the words name it
}

/** Where the message stands in a log of this machine's: what a later word of it is found by. One for each log it was written in. */
export interface RecordedRef { ref: string; project: string }

type Outcome = Pick<SentTo, 'delivery' | 'why' | 'machine'>;
interface Line { tags: string[]; label: string; outcome: Outcome }

const said = (delivery: Delivery, why: string | null = null, machine: string | null = null): Outcome => ({ delivery, why, machine });
const NOT_SAID = said('unknown');
const SENT = said('sent');

const TAKEN = /^(?:sent|woken|delivered)\b(?!\?)/;
const FAILED = /^(?:failed|refused|not (?:sent|delivered|addressed)|nothing was sent)|refuses it there|pushed to no one|: not delivered\)$/;
const UNKNOWN = /^(?:sent\?|woken\?|not known|uncertain|delivery uncertain|taken by another delivery)|could not be confirmed/;
const ASKED = /^(?:sent|woken)\?(?: \(woken\))?$/; // written to its session, and no answer that it was taken
const HELD = /^(?:held\b|pending\b|recorded and held)/;
const HELD_LEAD = /^recorded and held(?: \(held:\w+\))?(?: on (\S+))?: |^held: ?/;
const REFUSES = /^recorded: (\S+) admits nothing from another machine/;
// `recorded (on mini)` is today's; the other, that of the sminos whose `fate` says what became of it since
const KEPT = /^(?:recorded \(on ([^)]*)\)|written here, on its way to ([^;]+?))(?:[:;] (.*))?$/;
const KEPT_ONLY = /^not known yet whether it arrives$/; // what the step's own words say already
const HERE = /^recorded[;:] (.*the endpoint decides.*)$/; // in the log, and nothing decided of its way on
const OWED = /^(?:recorded: )?(.*the daemon delivers it.*)$/;
// Why sminos doesn't wake a session (its HOLD_WORDS), as the reason a person's words are kept for
const HOLDS: readonly (readonly [RegExp, FateWhy])[] = [
  [/another config dir/, 'config'], [/no conversation of it is on/, 'transcript'], [/its directory is gone/, 'cwd'], [/a folder macOS protects/, 'protected'],
  [/in a mode that asks for approval/, 'mode'], [/waking it failed/, 'failed'], [/MAWS stopped (?:it|the session) to save memory/, 'lane'],
];
const LOG_LINE = /^(?:recorded|copy) \S+ in /;
const RECORDED = /^recorded (\S+:\d+) in (.+)$/;
const ONE_DELIVERY = / \(the recipient \S.* reached: one delivery\)$/;

/** sminos's words for one recipient, by what its source says of each: a word not known here claims nothing. */
function outcomeOf(line: string): Outcome {
  const text = line.replace(ONE_DELIVERY, '').trim();
  if (TAKEN.test(text)) return SENT;
  if (UNKNOWN.test(text)) return said('unknown', ASKED.test(text) ? 'it may have been handed over' : text);
  const refusing = REFUSES.exec(text)?.[1];
  if (refusing !== undefined) return said('failed', fateWords({ step: 'undelivered', why: 'read-only' }, refusing).why, refusing);
  if (FAILED.test(text)) return said('failed', text.replace(/^(?:not sent|failed): ?/, '') || text);
  if (HELD.test(text)) return heldBy(text);
  const kept = KEPT.exec(text);
  if (kept) return said('kept', kept[3] === undefined || KEPT_ONLY.test(kept[3]) ? null : kept[3], kept[1] ?? kept[2] ?? null);
  const here = HERE.exec(text)?.[1];
  if (here !== undefined) return said('kept', here);
  if (text.startsWith('awaiting-admission')) return said('waiting', 'given to its session or about to be; not seen in its conversation yet');
  const owed = OWED.exec(text)?.[1];
  if (owed !== undefined) return said('waiting', owed);
  // A bare `recorded` was settled without a push: it stays in the log, and no one is told.
  return said('unknown', text === 'recorded' ? 'recorded, not pushed to it' : text || null);
}
function heldBy(text: string): Outcome {
  const machine = HELD_LEAD.exec(text)?.[1] ?? null;
  const why = HOLDS.find(([words]) => words.test(text))?.[1];
  return said('held', why === undefined ? text.replace(HELD_LEAD, '') || text : fateWords({ step: 'held', why }, machine).why, machine);
}

const unquoted = (tag: string) => tag.replaceAll('"', '');

function lineOf(text: string): Line | null {
  const arrow = text.startsWith('@') ? text.indexOf(' → ') : -1;
  const from = arrow < 0 ? 0 : arrow + 3;
  const colon = text.indexOf(': ', from);
  if (colon < 0) return null;
  const label = text.slice(from, colon);
  const tags = arrow >= 0 ? text.slice(0, arrow).split(', ') : text.startsWith('@') ? [label] : [];
  return { tags: tags.map(unquoted), label, outcome: outcomeOf(text.slice(colon + 2)) };
}

interface Answer { outcome: Outcome; names: string[]; text: string }

/** The engine's answer for one of the session's own agents; null for a line that is none. */
function answerOf(line: string): Answer | null {
  const plainSent = /^Sent to (.+)$/.exec(line);
  if (plainSent) return { outcome: SENT, names: [plainSent[1]!], text: line };
  if (!line.startsWith('{')) return null;
  try {
    const data = record(JSON.parse(line));
    if (typeof data?.success !== 'boolean') return null;
    const text = words(data.message) ?? '';
    const pin = record(data.pin);
    const names = [pin?.id, pin?.name, data.resumedAgentId, data.revivedAgentId].filter((name): name is string => typeof name === 'string');
    return { outcome: data.success ? SENT : said('failed', text || 'not delivered'), names, text };
  } catch {
    return null;
  }
}

const same = (outcomes: Outcome[]) => outcomes.every((outcome) => outcome.delivery === outcomes[0]?.delivery);
/** Outcomes that are one delivery, told of recipients that can't be told apart: the machine only where it is one too. */
const oneMachine = (outcomes: Outcome[]): Outcome[] => (outcomes.every((outcome) => outcome.machine === outcomes[0]?.machine) ? outcomes : outcomes.map((outcome) => ({ ...outcome, machine: null })));

/** Several recipients' outcomes as a broadcast's one: the least far of them, counted when they differ. */
function together(outcomes: Outcome[]): Outcome {
  if (outcomes.length === 0) return NOT_SAID;
  if (same(outcomes)) return oneMachine(outcomes)[0]!;
  const count = (delivery: Delivery) => outcomes.filter((outcome) => outcome.delivery === delivery).length;
  const order = ['failed', 'unknown', 'kept', 'held', 'waiting', 'sent'] as const;
  const counts = [...order].reverse().filter((delivery) => count(delivery) > 0).map((delivery) => `${count(delivery)} ${someWords(STEP_OF[delivery])}`);
  return said(order.find((delivery) => count(delivery) > 0)!, counts.join(', '));
}

function recipients(to: unknown): string[] | null {
  let list = typeof to === 'string' ? [to] : to;
  if (typeof to === 'string' && to.trimStart().startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(to); // the plugin reads a list written as a JSON string as the list
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      // a name that opens with a bracket
    }
  }
  if (!Array.isArray(list) || list.length === 0 || !list.every((one): one is string => typeof one === 'string' && one.trim() !== '')) return null;
  return [...new Set(list.map((one) => one.trim()))];
}

export function parseMessageAgent(input: unknown, result: ToolText | null): { message: string; to: SentTo[]; refs: RecordedRef[] } | null {
  const call = record(input);
  const written = recipients(call?.to);
  if (typeof call?.message !== 'string' || written === null) return null;
  const to = written.map((one): SentTo => ({ address: parseAddress(one), name: null, ...NOT_SAID }));
  if (result !== null) settle(to, result);
  return { message: call.message, to, refs: result === null ? [] : recordedIn(result.text) };
}

const recordedIn = (text: string): RecordedRef[] =>
  plain(text).split('\n').flatMap((line) => {
    const recorded = RECORDED.exec(line.trim());
    return recorded === null ? [] : [{ ref: recorded[1]!, project: recorded[2]! }];
  });

function settle(to: SentTo[], result: ToolText): void {
  const text = plain(result.text);
  if ((result.isError && endUnknown(text)) || /^Outcome uncertain: /.test(text)) {
    for (const one of to) Object.assign(one, said('unknown', reason(text)));
    return;
  }

  const left = new Set(to);
  const give = (one: SentTo, outcome: Outcome) => {
    Object.assign(one, outcome);
    left.delete(one);
  };
  const locals = to.filter((one) => !one.address.written.startsWith('@'));
  const addressed = to.filter((one) => one.address.written.startsWith('@'));
  const answers: Answer[] = [];
  let lines: Line[] = [];
  let run: Outcome | null = null; // sminos's whole run for the @ addresses, refused or without an answer
  for (const raw of text.split('\n')) {
    const bad = /^failed( or uncertain)?: /.exec(raw.trim());
    const line = raw.trim().slice(bad?.[0].length ?? 0);
    if (line === '' || LOG_LINE.test(line)) continue;
    const answer = answerOf(line);
    if (answer) {
      answers.push(answer);
      continue;
    }
    const local = bad || result.isError ? locals.find((one) => left.has(one) && line.startsWith(`${one.address.written}: `)) : undefined;
    if (local) {
      const why = line.slice(local.address.written.length + 2);
      // One uncertain delivery labels every failure of the call: these words are a refusal whatever the label.
      const certain = !bad?.[1] || /No agent named|not a local agent|not delivered/i.test(why);
      give(local, said(certain ? 'failed' : 'unknown', why));
      continue;
    }
    // Older plugins said a recipient they could not find in a line of its own, beside the others' outcomes.
    const missing = /^sminos: (?:warning: )?(?:no |you cannot tag yourself)/.test(line) ? addressed.find((one) => left.has(one) && line.split(/[\s()]+/).includes(one.address.written)) : undefined;
    if (missing) {
      give(missing, said('failed', reason(line)));
      continue;
    }
    const read = /^(?:sminos: |warning: |note: |\{)/.test(line) ? null : lineOf(line);
    if (read) lines.push(read);
    else if (bad) run ??= said(bad[1] ? 'unknown' : 'failed', reason(line));
  }

  const claim = (one: SentTo, line: Line) => {
    const named = line.tags.length > 0 && line.label !== line.tags[0] && one.address.kind === 'session' && one.address.name === null;
    give(one, line.outcome);
    if (named) one.name = line.label;
  };
  const broadcast = addressed.find((one) => one.address.kind === 'broadcast');
  if (broadcast && !result.isError) {
    // Its own line (`@all in acme: 3 sessions in acme`) counts who it was for; the others are one a recipient.
    const reached = lines.filter((line) => !line.tags.length);
    if (broadcast.address.name === 'log') give(broadcast, said('unknown', 'kept in a log, which no session reads'));
    else if (reached.length > 0) give(broadcast, together(reached.map((line) => line.outcome)));
    lines = [];
  }
  for (const one of addressed) {
    const line = lines.find((candidate) => candidate.tags.includes(unquoted(one.address.written)));
    if (line && left.has(one)) claim(one, line);
  }
  lines = lines.filter((line) => line.tags.length === 0);
  // By the name a line opens with. Two recipients of one name are told apart only where it makes no difference.
  const keyOf = ({ address }: SentTo) => (address.agent !== null ? `.${address.agent}` : address.name);
  const opens = (line: Line, key: string) => (key.startsWith('.') ? line.label.endsWith(key) : line.label === key);
  for (const key of new Set([...left].filter((one) => addressed.includes(one)).map(keyOf))) {
    if (key === null) continue;
    const mine = lines.filter((line) => opens(line, key));
    const theirs = addressed.filter((one) => left.has(one) && keyOf(one) === key);
    if (mine.length === 0) continue;
    const outcomes = mine.map((line) => line.outcome);
    if (mine.length === theirs.length && same(outcomes)) theirs.forEach((one, at) => give(one, oneMachine(outcomes)[at]!));
    lines = lines.filter((line) => !mine.includes(line));
  }
  // Older plugins' line for an address by id opens with the alias alone: the one line left is the one recipient's.
  const byId = addressed.filter((one) => left.has(one) && one.address.name === null);
  const outcomes = lines.map((line) => line.outcome);
  if (byId.length > 0 && byId.length === lines.length && same(outcomes) && !result.isError) {
    if (byId.length === 1 && byId[0]!.address.kind === 'session') byId[0]!.name = lines[0]!.label;
    byId.forEach((one, at) => give(one, oneMachine(outcomes)[at]!));
  }

  settleLocals(locals.filter((one) => left.has(one)), answers, give);
  for (const one of addressed) {
    // This session's own agent by its @ address, beside its plain name: the one local delivery served both.
    const twin = left.has(one) && one.address.agent !== null ? locals.find((local) => local.address.agent === one.address.agent && !left.has(local)) : undefined;
    if (twin) give(one, said(twin.delivery, twin.why));
  }

  if (result.isError || /^(?:failed: )?nothing was sent\s*$/m.test(text)) run = said('failed', run?.why ?? reason(text) ?? 'nothing was sent');
  if (run !== null) for (const one of left) if (result.isError || addressed.includes(one)) Object.assign(one, run);
}

/** The engine's answers to the session's own agents: by the id or name each gives, then in order where the counts agree. */
function settleLocals(locals: SentTo[], answers: Answer[], give: (one: SentTo, outcome: Outcome) => void): void {
  let open = locals;
  let unclaimed = answers;
  for (const one of locals) {
    const name = one.address.agent ?? one.address.name ?? '';
    const answer = unclaimed.find((candidate) => candidate.names.includes(name) || candidate.names.includes(one.address.written));
    if (!answer) continue;
    give(one, answer.outcome);
    open = open.filter((other) => other !== one);
    unclaimed = unclaimed.filter((other) => other !== answer);
  }
  if (open.length === unclaimed.length) open.forEach((one, at) => give(one, unclaimed[at]!.outcome));
}
