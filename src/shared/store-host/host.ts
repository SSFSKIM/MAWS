// What a surface that draws from a store's copy gives the board's and the sheet's components, in the parts that are
// neither's (the hosted store's H7, Z7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "Interfaces
// and Dependencies"). A store's host answers a press only with whether the hub recorded it; its verdict comes with the
// copy, perhaps days later, so the components draw a press from where it stands (S1, S4). Like `@shared/attached-files/
// host` and `@shared/sealed-frame/host`, it names nothing of the board or the sheet.
//
// The components are bundled into the local page and the hosted page, so this module imports the protocol package as
// types alone (test/support/protocol-guard.test.ts holds it to that).
import type { PressFate } from 'org-protocol';

/** A machine as a surface of several names it: `ref` is the store's and the addresses' name for it (Z8); `name` is what a person reads. */
export type StoreMachine = { ref: string; name: string };

/** Where one press stands, as a card draws it: the hub's three states (Z2) with its answer (Z3), and two the surface
 *  alone knows. `unknown`: sent with no answer, and not found by its key (Z2); never drawn as not sent. `lost`: an act the
 *  surface kept, which the hub knows nothing of and will not take any more (H8's section 4), so it was not applied. */
export type PressStanding = { state: 'unknown' } | { state: 'lost' } | { state: 'waiting' } | { state: 'handed' } | Extract<PressFate, { state: 'answered' }>;

/** One press of the member's on a record of the part. `Line` is the unit's own line: `BoardActLine`, `SheetLine`. */
export type StorePress<Line> = {
  key: string; // the press's key at the hub: `again` and `cancel` name it
  record: string; // the record it names: a task's id, a sheet's storage session
  recorded: string | null; // the hub's clock when it took the press; null while its arrival is not known
  lines: readonly Line[] | null; // the lines it carries, where the host holds them; null: the hub gives no lines back (S7)
  standing: PressStanding;
  mine?: true; // H8: an act this device made and has not settled, whichever window or run of the app made it
  tried?: true; // H8: its lines were tried over the Mac's link as well, so they may be in the record already
  quiet?: true; // H8: what it came to is told elsewhere, or not yet, so a sheet makes no note of its verdicts by itself
  over?: true; // H8: the Mac's link said what became of its lines, so it stands over nothing, whatever `standing` says
};

/** What became of sending one press. `no`: the hub holds no press for it (its intake refused it, or nothing left the
 *  surface), and the same act pressed again is a new press. `unknown` is never answered where `no` is certain. */
export type Pressed = { sent: 'recorded'; press: string } | { sent: 'unknown'; press: string } | { sent: 'no'; message: string };

/** What both units' store hosts give for a press already made. Neither returns: what came of it is read from `presses`. */
export interface PressHost {
  again(press: string): void; // the same signed bytes again, under the same key (Z2); never another press
  cancel(press: string): void; // a `waiting` press; one already handed stays as it stands
}

/** What a part's copy says of itself (Z4's index, for one kind of one machine). */
export type PartCopy = {
  listed: string | null; // when the machine's latest list of the kind was taken; null: the hub holds none
  heard: string | null; // the machine's last store call
  gone: boolean; // the hub dropped the copy: thirty days unheard (the index's `silent`)
  on: boolean; // the kind is on at the machine
  readOnly: boolean;
  set: number | null; // the version of the kind's published set the machine's door takes; null: not known
  /** Whether the machine can be reached now, where the surface has a link of its own to it (H8's section 5): true, or since
   *  when it cannot (null where that is not known), which is how old its tasks are said to be. Absent: the surface cannot
   *  tell, and `heard` decides. */
  reachable?: true | { since: string | null };
  /** The machine is up and cannot read the kind's records itself just now (its sminos is away), where the surface knows:
   *  since when (null where that is not known). The copy moves no more until it can. */
  unread?: { since: string | null };
};

/** S9: how long a machine may make no store call before its part says how old its copy is. The bound Fleet Web's shell
 *  draws a quiet machine by, so the list and the shell never disagree on one page. */
export const COPY_BEHIND_MS = 10 * 60_000;

/** S9: whether a part's copy is drawn as behind: its machine cannot be reached, where the surface knows (`reachable`);
 *  elsewhere its machine's last store call (`heard`) is more than COPY_BEHIND_MS
 *  before `now`, or it was never heard from. Never by the copy's own time: a machine sends a list only when something
 *  changed, so an untouched board on a Mac that is awake has an old `listed`. A machine that cannot read the records
 *  itself (`unread`) has a copy left behind however well it is reached. */
export function copyBehind(copy: Pick<PartCopy, 'heard' | 'reachable' | 'unread'>, now: number): boolean {
  if (copy.unread !== undefined) return true;
  if (copy.reachable !== undefined) return copy.reachable !== true;
  return copy.heard === null || now - Date.parse(copy.heard) > COPY_BEHIND_MS;
}

/** How old a copy is said to be while its machine cannot read the records itself (`unread`): as of when it last could, or
 *  of the copy's own list where that is later, or nothing else is known. Null: not even a list. */
export function unreadSince(copy: Pick<PartCopy, 'listed' | 'unread'>): string | null {
  const since = copy.unread?.since ?? null;
  if (since === null || copy.listed === null) return since ?? copy.listed;
  return Date.parse(copy.listed) > Date.parse(since) ? copy.listed : since;
}
