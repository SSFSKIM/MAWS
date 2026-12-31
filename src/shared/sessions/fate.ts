// What became of a message to a session, as far as it is known (RW10's X11; docs/doperpowers/specs/2026-12-30-rw10-g7-
// message-fate-design.md, "The words"): the closed list of steps and of the reasons beside them, the reading of one that
// came from elsewhere, and the one table of a person's words for them. The transcript's rows, the reply line and a person's
// own Send to another machine take their words from here. Pure.

/**
 * How far it is known to have come: `kept`, written on the sender's machine; `left`, gone from there and nothing known since;
 * `there`, on the recipient's machine, which passes by itself; `held`, there, and waits for something that does not;
 * `undelivered`, known not to have arrived, for good; `handed`, given to the session's process; `entered`, in its
 * conversation; `answered`; `unknown`, nothing proves any of these.
 */
export const FATE_STEPS = ['kept', 'left', 'there', 'held', 'undelivered', 'handed', 'entered', 'answered', 'unknown'] as const;
export type FateStep = (typeof FATE_STEPS)[number];

/** Every reason some step is given with; which step takes which is the table's (some belong to two). */
export const FATE_WHYS = [
  'read-only', 'ended', 'lost', 'failed', 'not-reachable', // sminos's, of a message that did not arrive
  'config', 'transcript', 'cwd', 'protected', 'mode', 'lane', // and `cwd` and `failed`: why its machine holds one
  'stopped', 'ended-unexplained', 'moved', 'archived', 'elsewhere', 'trust', 'relay', 'start-failed', 'busy', 'older', 'no-wake', // of a person's Send to a session at rest
] as const;
export type FateWhy = (typeof FATE_WHYS)[number];

/**
 * Of a Send that did nothing: what has to be put right on the session's machine, or in this app, before another can end
 * differently. The rest pass by themselves, or the next press is on what the session shows by then.
 */
export const FAILS_AGAIN: ReadonlySet<unknown> = new Set([
  ...(['read-only', 'config', 'transcript', 'cwd', 'protected', 'mode', 'archived', 'trust', 'older', 'no-wake'] satisfies FateWhy[]),
  'unsupported', 'not-offered', 'grade', 'class', 'owners-only', 'ceiling', // the machine's refusals of any act: an update there, or a right this person hasn't got
]);

/** One recipient's. `id`: made by whoever recorded the message, before anything had an effect; `to` names the recipient. */
export interface Fate {
  id: string;
  to: string;
  step: FateStep;
  why?: FateWhy;
  at?: string; // since when, an ISO time
}

/** Known to have been given to the session at the least; what a tool on one machine says as "sent" proves this much. */
export const handedOver = (step: FateStep): boolean => step === 'handed' || step === 'entered' || step === 'answered';

/** The least far first, where one line speaks for several recipients; one that did not arrive before all, and one held before one that waits. */
export const LEAST_FAR: readonly FateStep[] = ['undelivered', 'unknown', 'kept', 'left', 'held', 'there', 'handed', 'entered', 'answered'];

interface Words {
  text: (machine: string | null) => string;
  some: string; // after a count of them: "2 on the way"
  more?: string; // what goes with the step where no reason is given
  why?: Partial<Record<FateWhy, (machine: string) => string>>;
}

// Lower case and without an end stop, to stand after a colon or alone. `machine` is null where it isn't known; the reasons
// of `held` don't name it, since they stand beside a step that does.
const WORDS: Readonly<Record<FateStep, Words>> = {
  kept: { text: (machine) => (machine === null ? 'written here' : `written here, on its way to ${machine}`), some: 'only written here', more: 'not known yet whether it arrives' },
  left: { text: (machine) => (machine === null ? 'on its way' : `on its way to ${machine}`), some: 'on the way', more: 'nothing known since' },
  there: { text: (machine) => (machine === null ? 'waiting' : `waiting on ${machine}`), some: 'waiting', more: 'it goes to the session by itself' },
  held: {
    text: (machine) => (machine === null ? 'held' : `held on ${machine}`), some: 'held', more: 'it waits until the session runs again',
    why: {
      config: () => 'the session runs with another Claude settings folder',
      transcript: () => 'the session’s conversation isn’t there',
      cwd: () => 'the session’s folder is gone',
      protected: () => 'macOS protects the session’s folder, and would ask before it starts',
      mode: () => 'it would stop to ask for approval as soon as it starts',
      failed: () => 'the session couldn’t be started, and is tried again',
      lane: () => 'MAWS stopped the session to save memory; it gets this once MAWS runs it again',
    },
  },
  undelivered: {
    text: () => 'not delivered', some: 'not delivered',
    why: {
      'read-only': (machine) => `${machine} takes nothing from other machines`,
      ended: () => 'the session ended first; if it is started again, send the message again', // nothing hands it over when the session returns
      lost: () => 'it was given to the session several times and never taken in',
      failed: (machine) => `it couldn’t be handed over on ${machine}`,
      'not-reachable': () => 'no session that can be reached there has that name',
      stopped: (machine) => `the session was stopped on ${machine}`,
      'ended-unexplained': (machine) => `the session has ended on ${machine}`,
      config: (machine) => `the session on ${machine} runs with another Claude settings folder`,
      transcript: (machine) => `the session’s conversation is missing on ${machine}`,
      protected: (machine) => `macOS protects the session’s folder on ${machine}, and would ask before it starts`,
      mode: (machine) => `the session on ${machine} would stop to ask for approval as soon as it starts`,
      moved: (machine) => `the conversation on ${machine} has moved on`,
      archived: (machine) => `the session is archived on ${machine}`,
      elsewhere: (machine) => `a terminal or a background job on ${machine} has the session`,
      cwd: (machine) => `the session’s folder is gone on ${machine}`,
      trust: (machine) => `${machine} asks whether to trust the session’s folder; open the session there`,
      relay: (machine) => `${machine} can’t reach the session’s model`,
      'start-failed': (machine) => `${machine} couldn’t start the session`,
      busy: (machine) => `${machine} is busy; try again in a moment`,
      older: (machine) => `MAWS here is older than on ${machine}, and can’t start this session there; update MAWS here`,
      'no-wake': (machine) => `the session was started in a terminal, and can’t be started from here; start it on ${machine}`,
    },
  },
  handed: { text: () => 'handed over', some: 'handed over', more: 'not seen in its conversation yet' },
  entered: { text: () => 'in its conversation', some: 'in the conversation' },
  answered: { text: () => 'answered', some: 'answered' },
  unknown: { text: () => 'not known', some: 'not known', more: 'it may have arrived' },
};

/** What a second send risks where nothing says that the first did not arrive. */
export const TWICE = 'sent again, it may arrive twice';

export interface FateWords {
  text: string; // the step, for a line: "waiting on mini"
  why: string | null; // the reason, or what goes with the step; null where the step says it all
  twice: string | null; // `TWICE` after `left` and `unknown`
}

/** A person's words for a fate. `machine`: the recipient's, where it is known. `said`: that machine's own sentence, which stands after the reason. */
export function fateWords({ step, why }: Pick<Fate, 'step' | 'why'>, machine: string | null, said?: string): FateWords {
  const words = WORDS[step];
  const reason = (why === undefined ? undefined : words.why?.[why]?.(machine ?? 'its machine')) ?? words.more ?? null;
  return {
    text: words.text(machine),
    why: said === undefined || said === '' ? reason : reason === null ? said : `${reason}: ${said}`,
    twice: step === 'left' || step === 'unknown' ? TWICE : null,
  };
}
/** The step's words after a count of the recipients it is true of. */
export const someWords = (step: FateStep): string => WORDS[step].some;

const text = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isStep = (value: unknown): value is FateStep => (FATE_STEPS as readonly unknown[]).includes(value);
/** Whether the step is ever given with this reason. */
const takes = (step: FateStep, why: unknown): why is FateWhy => typeof why === 'string' && WORDS[step].why !== undefined && Object.hasOwn(WORDS[step].why, why);

/** A fate as another process or machine wrote it. A step this build doesn't know is `unknown`, a reason it doesn't know is left out; null where it names no message or no recipient. */
export function readFate(value: unknown): Fate | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, to, step: given, why, at } = value as Record<string, unknown>;
  if (!text(id) || !text(to)) return null;
  const step = isStep(given) ? given : 'unknown';
  return { id, to, step, ...(takes(step, why) && { why }), ...(text(at) && !Number.isNaN(Date.parse(at)) && { at }) };
}
