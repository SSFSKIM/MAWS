// The `message` kind's presses (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS10 and MS12;
// Interfaces, "The kind"): one press, one reply, whose line is the words door's line less `press`, and the door's verdict
// as its receipt. The door itself, with its waits and refusals, is ./door.ts'; what is here is the kind's own.
//
// `admit` reads the press and the door's set, and nothing else, in this order: the kind off, `switched-off`; the press's
// shape, else `malformed`; the door's set (./door.ts); then the target, one who may converse with the session the line
// names. Whether the member may is press-check.ts' alone (converse-standing.ts). The set as read is told to the kind
// (`setRead`), whose stamp holds it.
//
// Running the door is the lookup, so the kind gives no `known` and no `stage`. **Nothing is started for a reply while the store
// may not carry its session** (MS12): carried is MS5's rule, the endpoint holding the session's record, its owners
// resolving to between one and `STORE_OWNERS_MAX`; a reply to a session that is not carried waits. Carried is asked
// once the machine's owners are read, again with the engine's judgment (`DoorContext.holds()`) in the step the command
// starts, and once more in the step that makes a verdict the receipt, with sminos's link whole (`linked()`; before the
// launch the engine's judgment asks it): a session no longer carried by then, or one whose records a link left behind,
// gets no receipt, and the press waits, the door keeping its verdict for the next try.
//
// A verdict's `words` are about the session the member was just judged on, so it is returned as printed. The kind gives no
// `verdict`: a reply's receipt is all the page is told (MS15).
//
// **A reply applied is journaled before its receipt** (MS17): in the step that makes an `applied` verdict the receipt,
// whatever its `delivery`, and under the same two checks, the reply's words are handed to the journal (`journalReply`),
// once by the press's key; a journal that cannot take them answers a wait and no receipt, so the door's kept verdict
// comes back on the next try and is journaled then. A refusal is journaled nowhere.
//
// **A receipt leaves only while its session is carried**: it is given with its session as its `about`, which the road
// keeps beside it, and `leaves(session)` (the kind's) asks "carried" and `linked()` again before each send of it, a
// retry's and one after a restart's too, so a receipt queued before its session's record left waits, unsent.
import { STORE_OWNERS_MAX, type MemberId, type Press } from 'org-protocol';
import { replyLineOf, type WordsDoor } from '@shared/message-store/reply';
import { resolveOwners } from '../fleet/select';
import type { SessionRecord } from '../sources';
import type { DoorAnswer, DoorContext, KindAdmit } from '../store/kind';
import { replyDoor } from './door';

export type MessagePressDeps = {
  /** MS2: the kind is on; off, every press is `switched-off`. */
  on: boolean;
  door: WordsDoor;
  /** The endpoint's records; `linked()` false: they are what a link left behind, and prove nothing of whose a session is. */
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

const wait = (why: string): DoorAnswer => ({ is: 'wait', why });

/** MS5's rule, which is MS12's "carried": `session`'s owners, resolved under the machine's `owners`, where the endpoint holds its record and they are between one and `STORE_OWNERS_MAX`; else null. */
export function carriedOwners(records: { recordOf(session: string): SessionRecord | null }, session: string, owners: readonly string[]): string[] | null {
  const record = records.recordOf(session);
  if (record === null) return null;
  const resolved = resolveOwners(record.owners, owners);
  return resolved.length >= 1 && resolved.length <= STORE_OWNERS_MAX ? resolved : null;
}

/** The `message` kind's `admit` and its door, over `deps.door`. */
export function messagePresses(deps: MessagePressDeps): { admit(press: Press): Promise<KindAdmit>; run(press: Press, ctx: DoorContext): Promise<DoorAnswer> } {
  const door = replyDoor({ kind: 'message', door: deps.door, setRead: (set) => deps.setRead(set), now: () => deps.now(), log: (line) => deps.log(line) });

  return {
    async admit(press) {
      if (!deps.on) return { ok: false, refusal: 'switched-off' };
      const line = replyLineOf(press);
      return line === null ? { ok: false, refusal: 'malformed' } : door.admit({ of: 'converse', session: line.session });
    },

    async run(press, ctx) {
      const line = replyLineOf(press);
      if (line === null) return { is: 'refusal', refusal: 'malformed' }; // admitted presses only reach here
      return door.run(press, line, ctx, async () => {
        const read = deps.machineOwners();
        const owners = await read.owners.catch(() => null);
        if (owners === null) return wait('owners-unread');
        /** MS12: the store may carry things of the session now (MS5), by the record and the owners as they are. */
        const carried = (): boolean => read.stands() && carriedOwners(deps.records, line.session, owners) !== null;
        const notCarried = (): DoorAnswer => {
          door.once(press, 'carried', 'its session is not one the store may carry now');
          return wait('not-carried');
        };
        if (!carried()) return notCarried();
        return {
          may: carried,
          // asked again in the step that makes the receipt, with no await between: none goes for a session that was withdrawn
          // while the door ran; the door keeps its verdict for the next try, should the session be carried again
          settle(verdict) {
            if (!deps.records.linked()) {
              // the records are what a link left behind: they cannot show whose the session is now
              door.once(press, 'linked', "sminos's link is not whole, so whose its session is cannot be told");
              return wait('not-linked');
            }
            if (!carried()) return notCarried();
            if (verdict.verdict === 'applied' && !deps.journalReply({ session: line.session, member: press.member, key: press.key, at: ctx.recorded, text: line.text })) {
              door.once(press, 'journal', 'the message journal could not keep its reply');
              return wait('not-journaled');
            }
            return { is: 'receipt', receipt: verdict, about: line.session };
          },
        };
      });
    },
  };
}
