// The `message` kind's presses (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS10 and MS12;
// Interfaces, "The kind"): one press, one reply, whose line is the words door's line less `press`, and the door's verdict
// as its receipt.
//
// `admit` reads the press, the pinned set's guards (@shared/message-store/reply) and the door's set, and nothing else, in
// this order: the kind off, `switched-off`; the press's shape, else `malformed`; the door's set: one that cannot be read
// is a wait, none is `old-door` (`no-door`), a set below `WORDS_DOOR_SET` or one that does not list `reply` is `old-door`
// (`set-1`); then the target, one who may converse with the session the line names. Whether the member may is
// press-check.ts' alone (converse-standing.ts). The set as read is told to the kind (`setRead`), whose stamp holds it.
//
// The door is run once for a press; running it is the lookup (the door answers its kept verdict to the same line again,
// whatever `press` holds), so the kind gives no `known` and no `stage`. **Nothing is started for a reply while the store
// may not carry its session** (MS12): carried is MS5's first case, the endpoint holding the session's record, not
// private, its owners resolving to between one and `STORE_OWNERS_MAX`; the door's verdict says more of a session than a
// count, so a reply to a session that is not carried waits, and is applied if it is made public again. Carried is asked
// once the machine's owners are read, again with the engine's judgment (`DoorContext.holds()`) in the step the command
// starts, and once more in the step that makes a verdict the receipt, with sminos's link whole (`linked()`; before the
// launch the engine's judgment asks it): a session no longer carried by then, or one whose records a link left behind,
// gets no receipt, and the press waits, the door keeping its verdict for the next try. The line written is the signed line serialised again with `press` added (`doorLine`): `at`
// the time the hub recorded the press, `proof` the press as proved. The run is bound to the door the admission proved:
// the token last read goes with the line, and the service runs nothing where the installed sminos is another by then.
//
// A verdict is a receipt only where the run exited 0 and printed one line that is a verdict of the set under the line's
// key; its `words` are about the session the member was just judged on, so it is returned as printed. Exit 2 is the door
// taking the line for none (`malformed`, `door`); every other exit, a timeout and a run that did not start are waits,
// the key as it was. The kind gives no `verdict`: a reply's receipt is all the page is told (MS15). Nothing logs a line,
// a verdict, a word or a proof: a press's key and an exit code.
//
// **A reply applied is journaled before its receipt** (MS17): in the step that makes an `applied` verdict the receipt,
// whatever its `delivery`, and under the same two checks, the reply's words are handed to the journal (`journalReply`),
// once by the press's key; a journal that cannot take them answers a wait and no receipt, so the door's kept verdict
// comes back on the next try and is journaled then. A refusal is journaled nowhere.
//
// **A receipt leaves only while its session is carried**: it is given with its session as its `about`, which the road
// keeps beside it, and `leaves(session)` (the kind's) asks "carried" and `linked()` again before each send of it, a
// retry's and one after a restart's too, so a receipt queued before its session turned private waits, unsent.
//
// **The hub's recorded time is its word, unsigned** (`DoorContext.recorded`): later than the machine's clock and
// `STORE_CLOCK_MS`, the press waits before anything runs, said once by key, since that time becomes a kept reply's
// number and the start of its thirty days.
import { STORE_CLOCK_MS, STORE_OWNERS_MAX, type MemberId, type Press } from 'org-protocol';
import { doorLine, isWordsVerdict, proofOf, REPLY_ACT, replyLineOf, WORDS_DOOR_SET, type WordsDoor, type WordsVerdict } from '@shared/message-store/reply';
import { resolveOwners } from '../fleet/select';
import type { SessionRecord } from '../sources';
import type { DoorAnswer, DoorContext, KindAdmit } from '../store/kind';

export type MessagePressDeps = {
  /** MS2: the kind is on; off, every press is `switched-off`. */
  on: boolean;
  door: WordsDoor;
  /** The endpoint's records; `linked()` false: they are what a link left behind, and prove nothing of a session's policy. */
  records: { recordOf(session: string): SessionRecord | null; linked(): boolean };
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** MS17: keeps an applied reply's words, once by `key`; false where they could not be kept now (the press waits). */
  journalReply(reply: { session: string; member: MemberId; key: string; at: string; text: string }): boolean;
  /** The door's set as `admit` last read it, a set's number or null for a sminos with no door (MS8). */
  setRead(set: number | null): void;
  /** The machine's clock: a press the hub says it recorded later than this and the protocol's skew waits. */
  now(): number;
  log(line: string): void;
};

const MALFORMED: KindAdmit = { ok: false, refusal: 'malformed' };
const OFF: KindAdmit = { ok: false, refusal: 'switched-off' };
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

/** MS12's "carried" (MS5's first case): the endpoint holds `session`'s record, not private, its owners resolving under the machine's `owners` to between one and `STORE_OWNERS_MAX`. */
export function carriedBy(records: { recordOf(session: string): SessionRecord | null }, session: string, owners: readonly string[]): boolean {
  const record = records.recordOf(session);
  if (record === null || record.access === 'private') return false;
  const resolved = resolveOwners(record.owners, owners);
  return resolved.length >= 1 && resolved.length <= STORE_OWNERS_MAX;
}

/** The `message` kind's `admit` and its door, over `deps.door`. */
export function messagePresses(deps: MessagePressDeps): { admit(press: Press): Promise<KindAdmit>; run(press: Press, ctx: DoorContext): Promise<DoorAnswer> } {
  /** The token of the door last read: an admission stands while it is the one that admission read. */
  let seen: string | null = null;
  const logged = new Set<string>();
  const once = (key: string, line: string) => {
    if (logged.has(key)) return;
    if (logged.size >= LOGGED_MAX) logged.clear();
    logged.add(key);
    deps.log(line);
  };

  return {
    async admit(press) {
      if (!deps.on) return OFF;
      const line = replyLineOf(press);
      if (line === null) return MALFORMED;
      const set = await deps.door.doorSet().catch(() => ({ is: 'unknown' }) as const);
      if (set.is === 'unknown') {
        seen = null; // a door that cannot be read now is not the one an earlier admission read
        return { ok: false, wait: 'door-unknown' };
      }
      seen = set.token;
      deps.setRead(set.is === 'set' ? set.set : null);
      if (set.is === 'none') return NO_DOOR;
      if (set.set < WORDS_DOOR_SET || !set.acts.includes(REPLY_ACT)) return OLD_DOOR;
      const token = set.token;
      return { ok: true, target: { of: 'converse', session: line.session }, stands: () => seen === token };
    },

    async run(press, ctx) {
      const token = seen; // read before anything awaits: the token the step's `stands()` held to
      const line = replyLineOf(press);
      if (line === null) return { is: 'refusal', refusal: 'malformed' }; // admitted presses only reach here
      const recorded = Date.parse(ctx.recorded);
      if (!Number.isFinite(recorded) || recorded > deps.now() + STORE_CLOCK_MS) {
        once(`${press.key}:recorded`, `endpoint: the store's message press ${press.key} waits: the hub says it was recorded later than this machine's clock allows`);
        return wait('recorded-ahead');
      }
      if (token === null) return wait('door-unknown');
      const read = deps.machineOwners();
      const owners = await read.owners.catch(() => null);
      if (owners === null) return wait('owners-unread');
      /** MS12: the store may carry things of the session now (MS5's first case), by the record and the owners as they are. */
      const carried = (): boolean => read.stands() && carriedBy(deps.records, line.session, owners);
      const notCarried = (): DoorAnswer => {
        once(`${press.key}:carried`, `endpoint: the store's message press ${press.key} waits: its session is not one the store may carry now`);
        return wait('not-carried');
      };
      if (!carried()) return notCarried();
      const written = doorLine(line, { at: ctx.recorded, proof: proofOf(press) });
      // the engine's judgment and the session's carriage, asked last, in the step the command starts (MAWS #1074)
      const ran = await deps.door.act(written, token, () => ctx.holds() && carried());
      if (!ran.started) return wait('not-started');
      if (ran.timedOut) return wait('timed-out');
      if (ran.code === 2) return { is: 'refusal', refusal: 'malformed', detail: 'door' }; // the door took it for no line: nothing applied
      if (ran.code === 3) {
        once(`${press.key}:3`, `endpoint: the store's words door refused to run for press ${press.key} (exit 3: the run kept a session's variable); it waits`);
        return wait('exit-3');
      }
      if (ran.code !== 0) return wait(`exit-${ran.code ?? 'none'}`); // 75, 1, a run killed: the key is as it was
      const verdict = verdictOf(ran.stdout, line.key);
      if (verdict === null) {
        once(`${press.key}:0`, `endpoint: the store's words door printed no verdict of press ${press.key}'s line (exit 0); it waits`);
        return wait('no-verdict');
      }
      // asked again in the step that makes the receipt, with no await between: a verdict says more of a session than a
      // count, so none goes for a session that turned private (or was withdrawn) while the door ran; the door keeps it
      // for the next try, should the session be carried again
      if (!deps.records.linked()) {
        // the records are what a link left behind: they cannot show the session has not turned private since
        once(`${press.key}:linked`, `endpoint: the store's message press ${press.key} waits: sminos's link is not whole, so its session's policy cannot be told`);
        return wait('not-linked');
      }
      if (!carried()) return notCarried();
      if (verdict.verdict === 'applied' && !deps.journalReply({ session: line.session, member: press.member, key: press.key, at: ctx.recorded, text: line.text })) {
        once(`${press.key}:journal`, `endpoint: the store's message press ${press.key} waits: the message journal could not keep its reply`);
        return wait('not-journaled');
      }
      return { is: 'receipt', receipt: verdict, about: line.session };
    },
  };
}
