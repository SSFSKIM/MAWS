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
// - What has gone into the session is gone from the message at once: its files, once they are in, before its text goes.
//   What is left is the record's words from then on, and is the line's to say, however soon it is refused. The stored
//   draft is not written again for it (the box may have a newer one by then): it stays the record's, `less` its files.
// - A message the session took within 300 ms whose row this window's conversation still lacks at 300 ms has a line until it comes.
// - A press is one hand-over: main numbers them, and a run whose number is no longer the record's sends nothing.
// - A session's messages are handed to main in the order they were pressed: the box is free while an earlier one still
//   uploads its files or starts the engine.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { Intent, IntentSend } from '@shared/ipc/schema/intent';
import { LINE_AFTER_MS, needsResume, notSentWords } from '@shared/intent/words';
import type { HumanPromptResult } from '../composer/submit/send-human-prompt';
import { beganHere, handing, intentOf, pressHere, standLine, tellWords } from '../stores/intents';
import { rowsGiven } from './rows';
import { rowMissing } from './shown';
import { lessFiles, wordsIn, type IntentWords } from './words';

/** One message on its way, as what decides how it goes sees it. */
export interface Press {
  readonly id: string;
  readonly less?: boolean; // a new press of the words whose files already went
  readonly conversation: string | null; // the engine session it was pressed in: it goes to no other
  gone(): boolean; // the person took it back, or another press has it: nothing more of it may go
  start(): Promise<boolean>; // before a file goes into the session by itself; false: it was taken back
  left(text: string): void; // its files are in, and gone from the message: this text is left to go
  send<N extends IntentSend>(name: N, input: CommandInput<N>, caption?: string | null): Promise<CommandResult<N>>;
}
export type Go = (press: Press) => Promise<HumanPromptResult>;

/** `line`: the message's line has the words, by this id; else its end, the words still where they were pressed. */
export type PressAnswer = { line: string } | { line: null; result: HumanPromptResult; error?: unknown };

/** The session's box, for a message of its. */
export interface PressedBox {
  back(): void; // takes the words again: a card holds the message, which no line can say
}
export interface PressInput {
  finished?: (() => void) | undefined; // release what the send needs after its turn, not at the field’s handoff
  id?: string; // RW9 F6: the id its chat's start was written down with; else one of its own
  to: AppSessionId;
  words: IntentWords;
  conversation: string | null; // the engine session the window shows
  draft: { version: string; stored: boolean } | null; // the stored draft these exact words are, or are about to be
  after?: boolean; // it is asked to go after the running turn, not into it
  files?: boolean; // some of it goes up by itself first
  // Its box empties for the line, so what main refuses is the line's at once. Absent: a field that says a refusal itself
  // while it still can.
  box?: PressedBox;
  pressedAt?: number; // the press it is the last step of (an edit's, after its rewind); else now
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

async function run(client: MawsBridge, one: { id: string; press: number }, input: Pick<PressInput, 'to' | 'conversation' | 'box'> & { less?: boolean; resume?: true | undefined }, go: Go, way: Way, refusedAtBegin?: string): Promise<void> {
  const { id } = one;
  const turn = takeTurn(input.to);
  let handed = false;
  let unknown = false;
  let theirs: string | undefined; // the command's own words for why it did not go, which main's record says already
  let stopped = false; // a person stopped its session there: its line alone asks whether to start it (RW10 G2)
  let less = false; // some of it is in the session already
  const press: Press = {
    id,
    conversation: input.conversation,
    less: input.less ?? false,
    gone: () => {
      // Main can end an offline press before its answer. Its change event may still be on the way.
      if (refusedAtBegin !== undefined) return true;
      const held = intentOf(id);
      // one that may have arrived before is not dropped when it is taken back: it says so again
      return held === undefined || held.press !== one.press || (!handed && held.stands !== 'ready' && held.stands !== 'out');
    },
    async start() {
      const started = await client.invoke('intent.start', one);
      return started.ok && started.value.started;
    },
    left(text) {
      less = true;
      const held = intentOf(id);
      const words = held === undefined ? null : wordsIn(held);
      if (words !== null) void tellWords(client, id, { ...lessFiles(words, text), less: true });
    },
    async send(name, asked, caption) {
      // Remote media goes under this press too. Main needs the words before committing, even if this window reloads.
      const held = intentOf(id);
      const words = caption == null || held === undefined ? null : wordsIn(held);
      const remaining = caption == null || words === null ? null : lessFiles(words, caption);
      handed = true;
      // `resume` (RW10 G2): the person said to start what was stopped there
      const sent = client.invoke('intent.send', { ...one, name, input: asked, ...(name === 'laneA.media' && { remaining }), ...(input.resume && { resume: true as const }) });
      if (name !== 'laneA.media') turn.over(); // the caption keeps this turn
      const answered = await sent;
      const result = (answered.ok ? answered.value : answered) as CommandResult<typeof name>;
      if (name === 'laneA.media' && remaining !== null && result.ok && (result.value as { state?: string }).state === 'done') {
        handed = false; // the caption has not gone
        less = true;
      }
      unknown = unsure(result);
      theirs = reasonIn(result);
      // A terminal's refusal is a delivery result, not an IPC error. Peers too needs the line for Resume & send.
      stopped = result.ok ? name === 'laneA.send' && needsResume((result.value as { code?: unknown }).code) : needsResume((result.error.issues as { refusal?: unknown } | null | undefined)?.refusal);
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
  const end = (is: 'back' | 'landed' | 'not-sent' | 'unknown', why?: string) => client.invoke('intent.end', { ...one, is, ...(why !== undefined && { why }) });
  if (result.disposition === 'unconfirmed') return way.take();
  if (result.disposition === 'held') {
    void end('back');
    if (way.taken()) input.box?.back();
    return way.answer(result);
  }
  if (result.disposition !== 'refused') {
    if (!handed) await end('landed'); // a message of files alone: all of it is in the session
    return way.answer(result);
  }
  if (press.gone()) {
    const held = intentOf(id);
    if (held === undefined || held.press !== one.press) return way.answer(result);
    // main ended it before anything was handed over: the machine doesn't answer
    if (input.box !== undefined || way.taken()) return way.take();
    void client.invoke('intent.close', { ...one, as: 'edit' });
    return way.answer(refused(held.why ?? refusedAtBegin));
  }
  const why = failed ? wordsOf(error) : result.reason;
  if (!handed) {
    if (result.unsure) {
      void end('unknown', why);
      return way.take();
    }
    if (!less && !way.taken()) {
      void end('back');
      return way.answer(result, error);
    }
    void end('not-sent', notSentWords(why ?? 'the session did not take it'));
    return way.take();
  }
  // main's record has the reason; what this window knows better of it is told: whom to ask, and what went in before
  if (!unknown && why !== undefined && (less || (!failed && why !== theirs))) void end('not-sent', notSentWords(why));
  if (input.box !== undefined || unknown || less || stopped) return way.take();
  if (!way.taken()) void client.invoke('intent.close', { ...one, as: 'edit' }); // its field says it, and keeps the words
  way.answer(result, error);
}

/** The person sends these words to the session: `go` says how. */
export function press(client: MawsBridge, input: PressInput, go: Go): Promise<PressAnswer> {
  const id = input.id ?? crypto.randomUUID();
  const { pressedAt = Date.now() } = input;
  pressHere(id);
  const { to, words, conversation, draft, after = false, files = false } = input;
  const begun = client.invoke('intent.begin', { id, to, pressedAt, conversation, draft: draft?.version ?? null, stored: draft?.stored ?? false, after, files, rows: rowsGiven(to), ...words });
  return new Promise((resolve) => {
    let over = false;
    let recorded = false;
    let due = false;
    const settle = (answer: PressAnswer) => {
      if (over) return;
      over = true;
      resolve(answer);
    };
    const take = (line: string = id) => {
      if (over) return;
      standLine(line);
      settle({ line });
    };
    setTimeout(() => {
      due = true;
      if (!over && recorded) take();
      const held = intentOf(id);
      if (over && held !== undefined && rowMissing(held)) standLine(id); // the session took it, and nothing shows it yet
    }, LINE_AFTER_MS);
    void (async () => {
      const began = await begun;
      if (!began.ok) return settle({ line: null, result: refused(began.error.message) });
      if (began.value.joined) return take(began.value.id);
      const one = { id, press: began.value.press };
      beganHere({ ...one, kind: 'message', to, machine: null, pressedAt, stands: 'ready', asking: false, hold: null, why: null, code: null, hidden: false, after, less: false, doubt: false, ...words, draft: draft?.version ?? null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null });
      recorded = true;
      if (due) take();
      let taken = false;
      await run(client, one, input, go, {
        take: () => {
          taken = true;
          take();
        },
        taken: () => taken || due,
        answer: (result, error) => settle({ line: null, result, ...(error !== undefined && { error }) }),
      }, began.value.refused);
    })().finally(input.finished);
  });
}

/** Send again: main gave this window the message as a new press (`intent.again`); its line stands. */
export const pressAgain = (client: MawsBridge, intent: Intent, conversation: string | null, go: Go, box: PressedBox, resume?: true): Promise<void> =>
  run(client, { id: intent.id, press: intent.press }, { to: intent.to as AppSessionId, conversation, box, less: intent.less, resume }, go, { take: () => {}, taken: () => true, answer: () => {} });
