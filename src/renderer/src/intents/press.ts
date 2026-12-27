// RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): the one way a person's message leaves this window, from
// the composer and from every other place that sends words. The press is recorded in main first (`intent.begin`); what was
// always decided here still is (`go`: steer or send, the files that go up first, an engine started first, what a setup
// card holds), and the message itself goes as `intent.send`, whose record says the rest.
//
// - To 300 ms the words stand where they were pressed. A message that ends before that is its presser's to answer, and no
//   line is drawn. At 300 ms, or as soon as main says it did not go or may not have, the line has them (`line`): the box
//   empties in that same step, and what becomes of the message after is the line's to say.
// - A refusal before anything was handed to main leaves the words where they are, and the record goes. Once the line has
//   the words, it says the refusal.
// - A session's messages are handed to main in the order they were pressed: the box is free while an earlier one still
//   uploads its files or starts the engine.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { Intent, IntentSend } from '@shared/ipc/schema/intent';
import { LINE_AFTER_MS, notSentWords } from '@shared/intent/words';
import type { HumanPromptResult } from '../composer/submit/send-human-prompt';
import { beganHere, handing, intentOf, pressHere, standLine } from '../stores/intents';
import type { IntentWords } from './words';

/** One message on its way, as what decides how it goes sees it. */
export interface Press {
  readonly id: string;
  gone(): boolean; // the person took it back: nothing more of it may go
  start(): Promise<boolean>; // before a file goes into the session by itself; false: it was taken back
  left(words: IntentWords): void; // what went in already is gone from the message: these words are left
  send<N extends IntentSend>(name: N, input: CommandInput<N>): Promise<CommandResult<N>>;
}
export type Go = (press: Press) => Promise<HumanPromptResult>;

/** `line`: the message's line has the words, by this id; else its end, the words still where they were pressed. */
export type PressAnswer = { line: string } | { line: null; result: HumanPromptResult; error?: unknown };

export interface PressInput {
  to: AppSessionId;
  words: IntentWords;
  conversation: string | null; // the engine session the window shows
  draft: { version: string; stored: boolean } | null; // the stored draft these exact words are, or are about to be
  // Its box empties for the line, so what main refuses is the line's at once, and what no line can say goes back to it
  // (a card that holds the message). Absent: a field that says a refusal itself while it still can.
  box?: { back(): void };
}

const refused = (reason?: string): HumanPromptResult => ({ disposition: 'refused', started: false, ...(reason !== undefined && { reason }) });
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** Nobody can say whether it arrived. */
const unsure = (result: CommandResult<IntentSend>): boolean =>
  result.ok ? (result.value as { state?: unknown }).state === 'unknown' : result.error.code === 'timeout' || (result.error.issues as { unknown?: unknown } | null | undefined)?.unknown !== undefined;

const reasonIn = (result: CommandResult<IntentSend>): string | undefined => {
  if (!result.ok) return result.error.message;
  const { reason, message } = (result.value ?? {}) as { reason?: string; message?: string };
  return reason ?? message;
};

// Whose turn it is to hand a message of a session to main.
function takeTurn(to: AppSessionId): { before: Promise<void>; over(): void } {
  const before = handing.get(to) ?? Promise.resolve();
  let over!: () => void;
  const mine = new Promise<void>((resolve) => (over = resolve));
  const tail = before.then(() => mine);
  handing.set(to, tail);
  void tail.then(() => void (handing.get(to) === tail && handing.delete(to)));
  return { before, over };
}

interface Way { take(): void; taken(): boolean; answer(result: HumanPromptResult, error?: unknown): void }

async function run(client: MawsBridge, id: string, input: Pick<PressInput, 'to' | 'box'>, go: Go, way: Way): Promise<void> {
  const turn = takeTurn(input.to);
  let handed = false;
  let unknown = false;
  let theirs: string | undefined; // the command's own words for why it did not go, which main's record says already
  let left: IntentWords | null = null;
  const press: Press = {
    id,
    gone: () => {
      const held = intentOf(id);
      // one that may have arrived before is not dropped when it is taken back: it says so again
      return held === undefined || (!handed && held.stands !== 'ready' && held.stands !== 'out');
    },
    async start() {
      const started = await client.invoke('intent.start', { id });
      return started.ok && started.value.started;
    },
    left: (words) => void (left = words),
    async send(name, asked) {
      handed = true;
      const sent = client.invoke('intent.send', { id, name, input: asked });
      turn.over();
      const answered = await sent;
      const result = (answered.ok ? answered.value : answered) as CommandResult<typeof name>;
      unknown = unsure(result);
      theirs = reasonIn(result);
      return result;
    },
  };
  let result: HumanPromptResult = refused();
  let error: unknown;
  let failed = false;
  await turn.before;
  try {
    if (!press.gone()) result = await go(press);
  } catch (thrown) {
    failed = true;
    error = thrown;
  } finally {
    turn.over();
  }
  const end = (why: string | null) => client.invoke('intent.end', { id, why, ...(why !== null && left !== null && { text: left.text, doc: left.doc }) });
  if (result.disposition === 'unconfirmed') return way.take();
  if (result.disposition === 'held') {
    void end(null);
    if (way.taken()) input.box?.back();
    return way.answer(result);
  }
  if (result.disposition !== 'refused') {
    if (!handed) await end(null); // a message of files alone: all of it is in the session
    return way.answer(result);
  }
  if (press.gone()) {
    const held = intentOf(id);
    if (held === undefined || handed) return way.answer(result);
    // main ended it before anything was handed over: the machine doesn't answer
    if (input.box !== undefined || way.taken()) return way.take();
    void client.invoke('intent.close', { id });
    return way.answer(refused(held.why ?? undefined));
  }
  const why = failed ? wordsOf(error) : result.reason;
  if (!handed) {
    void end(way.taken() ? notSentWords(why ?? 'the session did not take it') : null);
    return way.answer(result, error);
  }
  // main's record has the reason; what this window knows better of it is told: whom to ask, and what went in before
  if (unknown && left !== null) void client.invoke('intent.words', { id, ...(left as IntentWords) });
  else if (!unknown && why !== undefined && (left !== null || (!failed && why !== theirs))) void end(notSentWords(why));
  if (input.box !== undefined || unknown) return way.take();
  if (!way.taken()) void client.invoke('intent.close', { id }); // its field says it, and keeps the words
  way.answer(result, error);
}

/** The person sends these words to the session: `go` says how. */
export function press(client: MawsBridge, input: PressInput, go: Go): Promise<PressAnswer> {
  const id = crypto.randomUUID();
  const pressedAt = Date.now();
  pressHere(id);
  const { to, words, conversation, draft } = input;
  const begun = client.invoke('intent.begin', { id, to, pressedAt, conversation, draft: draft?.version ?? null, stored: draft?.stored ?? false, ...words });
  return new Promise((resolve) => {
    let over = false;
    let recorded = false;
    let due = false;
    const settle = (answer: PressAnswer) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      resolve(answer);
    };
    const take = (line: string = id) => {
      if (over) return;
      standLine(line);
      settle({ line });
    };
    const timer = setTimeout(() => {
      due = true;
      if (recorded) take();
    }, LINE_AFTER_MS);
    void (async () => {
      const began = await begun;
      if (!began.ok) return settle({ line: null, result: refused(began.error.message) });
      if (began.value.joined) return take(began.value.id);
      beganHere({ id, kind: 'message', to, machine: null, pressedAt, stands: 'ready', asking: false, hold: null, why: null, code: null, doubt: false, ...words, draft: draft?.version ?? null, messageUuid: null, queueId: null, seen: false, request: null });
      recorded = true;
      if (due) take();
      let taken = false;
      await run(client, id, input, go, {
        take: () => {
          taken = true;
          take();
        },
        taken: () => taken || due,
        answer: (result, error) => settle({ line: null, result, ...(error !== undefined && { error }) }),
      });
    })();
  });
}

/** Send again: main gave this window the message as a new press (`intent.again`); its line stands. */
export const pressAgain = (client: MawsBridge, intent: Intent, go: Go, back: () => void): Promise<void> =>
  run(client, intent.id, { to: intent.to as AppSessionId, box: { back } }, go, { take: () => {}, taken: () => true, answer: () => {} });
