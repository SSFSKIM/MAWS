// A reply handed to sminos's words door (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS10, MS12), for
// every kind whose press is one: the `message` kind (./press.ts) and the `inbox` kind (../inbox/kind.ts). Its waits and its
// refusals are here once; what a kind asks besides, before a command starts and before a verdict is a receipt, is its own.
//
// `admit` reads the door's set: one that cannot be read is a wait, none is `old-door` (`no-door`), a set below
// `WORDS_DOOR_SET` or one that does not list `reply` is `old-door` (`set-1`).
//
// The door is run once for a press; running it is the lookup (the door answers its kept verdict to the same line again,
// whatever `press` holds). The line written is the signed line serialised again with `press` added (`doorLine`): `at`
// the time the hub recorded the press, `proof` the press as proved. The run is bound to the door the admission proved:
// the token last read goes with the line, and the service runs nothing where the installed sminos is another by then.
// `may` and the engine's judgment (`DoorContext.holds()`) are asked in the step the command starts.
//
// A verdict is a receipt only where the run exited 0 and printed one line that is a verdict of the set under the line's
// key; it is handed to `settle` as printed. Exit 2 is the door taking the line for none (`malformed`, `door`); every
// other exit, a timeout and a run that did not start are waits, the key as it was. Nothing logs a line, a verdict, a word
// or a proof: a press's key and an exit code.
//
// **The hub's recorded time is its word, unsigned** (`DoorContext.recorded`): later than the machine's clock and
// `STORE_CLOCK_MS`, the press waits before anything runs, said once by key.
import { STORE_CLOCK_MS, type Press } from 'org-protocol';
import { doorLine, isWordsVerdict, proofOf, REPLY_ACT, WORDS_DOOR_SET, type ReplyLine, type WordsDoor, type WordsVerdict } from '@shared/message-store/reply';
import type { DoorAnswer, DoorContext, KindAdmit, PressTarget } from '../store/kind';

export type ReplyDoorDeps = {
  /** The kind's name, for the log. */
  kind: string;
  door: WordsDoor;
  /** The door's set as `admit` last read it, a set's number or null for a sminos with no door. */
  setRead?(set: number | null): void;
  /** The machine's clock: a press the hub says it recorded later than this and the protocol's skew waits. */
  now(): number;
  log(line: string): void;
};
/** What a kind asks of one reply: `may`, with no await, as the command starts; `settle` makes its verdict the answer. */
export type ReplyTerms = { may(): boolean; settle(verdict: WordsVerdict): DoorAnswer | Promise<DoorAnswer> };

const OLD_DOOR: KindAdmit = { ok: false, refusal: 'old-door', detail: `set-${WORDS_DOOR_SET}` };
const NO_DOOR: KindAdmit = { ok: false, refusal: 'old-door', detail: 'no-door' };
const wait = (why: string): DoorAnswer => ({ is: 'wait', why });
/** How many presses' log lines are remembered, so a press is told of once without the set growing for ever. */
const LOGGED_MAX = 1_000;

/** The verdict a run printed for `key`: one line, a verdict of the set, under the line's key; else null. */
function verdictOf(stdout: string, key: string): WordsVerdict | null {
  const text = stdout.endsWith('\n') ? stdout.slice(0, -1) : stdout;
  if (text === '' || text.includes('\n')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isWordsVerdict(parsed) && parsed.key === key ? parsed : null;
}

export function replyDoor(deps: ReplyDoorDeps) {
  /** The token of the door last read: an admission stands while it is the one that admission read. */
  let seen: string | null = null;
  const logged = new Set<string>();
  /** Says `words` of `press` once, by `why`. */
  const once = (press: Press, why: string, words: string) => {
    const key = `${press.key}:${why}`;
    if (logged.has(key)) return;
    if (logged.size >= LOGGED_MAX) logged.clear();
    logged.add(key);
    deps.log(`endpoint: the store's ${deps.kind} press ${press.key} waits: ${words}`);
  };

  return {
    once,

    async admit(target: PressTarget): Promise<KindAdmit> {
      const set = await deps.door.doorSet().catch(() => ({ is: 'unknown' }) as const);
      if (set.is === 'unknown') {
        seen = null; // a door that cannot be read now is not the one an earlier admission read
        return { ok: false, wait: 'door-unknown' };
      }
      seen = set.token;
      deps.setRead?.(set.is === 'set' ? set.set : null);
      if (set.is === 'none') return NO_DOOR;
      if (set.set < WORDS_DOOR_SET || !set.acts.includes(REPLY_ACT)) return OLD_DOOR;
      const token = set.token;
      return { ok: true, target, stands: () => seen === token };
    },

    /** `terms`: read once the hub's time and the door are known to stand; an answer in their place is the press's. */
    async run(press: Press, line: ReplyLine, ctx: DoorContext, terms: ReplyTerms | (() => Promise<ReplyTerms | DoorAnswer>)): Promise<DoorAnswer> {
      const token = seen; // read before anything awaits: the token the step's `stands()` held to
      const recorded = Date.parse(ctx.recorded);
      if (!Number.isFinite(recorded) || recorded > deps.now() + STORE_CLOCK_MS) {
        once(press, 'recorded', "the hub says it was recorded later than this machine's clock allows");
        return wait('recorded-ahead');
      }
      if (token === null) return wait('door-unknown');
      const asked = typeof terms === 'function' ? await terms() : terms;
      if ('is' in asked) return asked;
      const written = doorLine(line, { at: ctx.recorded, proof: proofOf(press) });
      // the engine's judgment and the kind's own, asked last, in the step the command starts (MAWS #1074)
      const ran = await deps.door.act(written, token, () => ctx.holds() && asked.may());
      if (!ran.started) return wait('not-started');
      if (ran.timedOut) return wait('timed-out');
      if (ran.code === 2) return { is: 'refusal', refusal: 'malformed', detail: 'door' }; // the door took it for no line: nothing applied
      if (ran.code === 3) {
        once(press, '3', "the words door refused to run (exit 3: the run kept a session's variable)");
        return wait('exit-3');
      }
      if (ran.code !== 0) return wait(`exit-${ran.code ?? 'none'}`); // 75, 1, a run killed: the key is as it was
      const verdict = verdictOf(ran.stdout, line.key);
      if (verdict === null) {
        once(press, '0', 'the words door printed no verdict of its line (exit 0)');
        return wait('no-verdict');
      }
      return asked.settle(verdict);
    },
  };
}
