// MessageAgent's call and its result: each recipient with what became of the message. The result is `sminos say`'s lines
// (`<alias>: <outcome>`, opened by the tag where that names the recipient otherwise: `@4f2a91c0 → planner: sent`), one
// SendMessage answer (JSON) for each of the session's own agents, and `failed: …` / `failed or uncertain: …`. Pure.
import { parseAddress, type Address } from './address';
import { endUnknown, plain, reason, record, words, type ToolText } from './text';

/** `sent`: the recipient has it, or its machine is to push it. `held`: recorded, and waits on something of the recipient's. */
export type Delivery = 'sent' | 'held' | 'failed' | 'unknown';

export interface SentTo {
  address: Address;
  name: string | null; // the name the result gives a session addressed by its id
  delivery: Delivery;
  why: string | null; // words for a failed or held one, and for an unknown one the result speaks of
}

type Outcome = Pick<SentTo, 'delivery' | 'why'>;
interface Line { tags: string[]; label: string; outcome: Outcome }

const NOT_SAID: Outcome = { delivery: 'unknown', why: null };
const SENT: Outcome = { delivery: 'sent', why: null };

const TAKEN = /^(?:sent|woken|delivered)\b(?!\?)/;
const FAILED = /^(?:failed|refused|not (?:sent|delivered|addressed)|nothing was sent)|refuses it there|pushed to no one|: not delivered\)$/;
const UNKNOWN = /^(?:sent\?|woken\?|not known|uncertain|delivery uncertain|taken by another delivery)|could not be confirmed|the endpoint decides/;
const HELD = /^(?:held\b|pending\b|recorded and held)/;
const GOES = /^(?:awaiting-admission|recorded \(on [^)]*\))|the daemon delivers it/; // owed to it, and pushed with no act of anyone's
const LOG_LINE = /^(?:recorded|copy) \S+ in /;
const ONE_DELIVERY = / \(the recipient \S.* reached: one delivery\)$/;

/** sminos's words for one recipient, by what its source says of each: a word not known here claims nothing. */
function outcomeOf(said: string): Outcome {
  const text = said.replace(ONE_DELIVERY, '').trim();
  if (TAKEN.test(text)) return SENT;
  if (UNKNOWN.test(text)) return { delivery: 'unknown', why: text };
  if (FAILED.test(text)) return { delivery: 'failed', why: text.replace(/^(?:not sent|failed): ?/, '') || text };
  if (HELD.test(text)) return { delivery: 'held', why: text.replace(/^recorded and held(?: \(held:\w+\))?(?: on \S+)?: |^held: ?/, '') || text };
  if (GOES.test(text)) return SENT;
  // A bare `recorded` was settled without a push: it stays in the log, and no one is told.
  return { delivery: 'unknown', why: text === 'recorded' ? 'recorded, not pushed to it' : text || null };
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
    return { outcome: data.success ? SENT : { delivery: 'failed', why: text || 'not delivered' }, names, text };
  } catch {
    return null;
  }
}

const same = (outcomes: Outcome[]) => outcomes.every((outcome) => outcome.delivery === outcomes[0]?.delivery);

/** Several recipients' outcomes as a broadcast's one: the worst of them, counted when they differ. */
function together(outcomes: Outcome[]): Outcome {
  if (outcomes.length === 0) return NOT_SAID;
  if (same(outcomes)) return outcomes[0]!;
  const count = (delivery: Delivery) => outcomes.filter((outcome) => outcome.delivery === delivery).length;
  const order = ['failed', 'unknown', 'held', 'sent'] as const;
  const label = { sent: 'sent', held: 'held', failed: 'failed', unknown: 'not confirmed' };
  const said = [...order].reverse().filter((delivery) => count(delivery) > 0).map((delivery) => `${count(delivery)} ${label[delivery]}`);
  return { delivery: order.find((delivery) => count(delivery) > 0)!, why: said.join(', ') };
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

export function parseMessageAgent(input: unknown, result: ToolText | null): { message: string; to: SentTo[] } | null {
  const call = record(input);
  const written = recipients(call?.to);
  if (typeof call?.message !== 'string' || written === null) return null;
  const to = written.map((one): SentTo => ({ address: parseAddress(one), name: null, ...NOT_SAID }));
  if (result !== null) settle(to, result);
  return { message: call.message, to };
}

function settle(to: SentTo[], result: ToolText): void {
  const text = plain(result.text);
  if ((result.isError && endUnknown(text)) || /^Outcome uncertain: /.test(text)) {
    for (const one of to) Object.assign(one, { delivery: 'unknown', why: reason(text) });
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
      give(local, { delivery: certain ? 'failed' : 'unknown', why });
      continue;
    }
    // Older plugins said a recipient they could not find in a line of its own, beside the others' outcomes.
    const missing = /^sminos: (?:warning: )?(?:no |you cannot tag yourself)/.test(line) ? addressed.find((one) => left.has(one) && line.split(/[\s()]+/).includes(one.address.written)) : undefined;
    if (missing) {
      give(missing, { delivery: 'failed', why: reason(line) });
      continue;
    }
    const read = /^(?:sminos: |warning: |note: |\{)/.test(line) ? null : lineOf(line);
    if (read) lines.push(read);
    else if (bad) run ??= { delivery: bad[1] ? 'unknown' : 'failed', why: reason(line) };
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
    if (broadcast.address.name === 'log') give(broadcast, { delivery: 'unknown', why: 'kept in a log, which no session reads' });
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
    if (mine.length === theirs.length && same(mine.map((line) => line.outcome))) theirs.forEach((one, at) => give(one, mine[at]!.outcome));
    lines = lines.filter((line) => !mine.includes(line));
  }
  // Older plugins' line for an address by id opens with the alias alone: the one line left is the one recipient's.
  const byId = addressed.filter((one) => left.has(one) && one.address.name === null);
  if (byId.length > 0 && byId.length === lines.length && same(lines.map((line) => line.outcome)) && !result.isError) {
    if (byId.length === 1 && byId[0]!.address.kind === 'session') byId[0]!.name = lines[0]!.label;
    byId.forEach((one, at) => give(one, lines[at]!.outcome));
  }

  settleLocals(locals.filter((one) => left.has(one)), answers, give);
  for (const one of addressed) {
    // This session's own agent by its @ address, beside its plain name: the one local delivery served both.
    const twin = left.has(one) && one.address.agent !== null ? locals.find((local) => local.address.agent === one.address.agent && !left.has(local)) : undefined;
    if (twin) give(one, { delivery: twin.delivery, why: twin.why });
  }

  if (result.isError || /^(?:failed: )?nothing was sent\s*$/m.test(text)) run = { delivery: 'failed', why: run?.why ?? reason(text) ?? 'nothing was sent' };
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
