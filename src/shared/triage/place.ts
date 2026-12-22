// Where a session is listed for the person (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "One rule
// decides the place"). This is the only place that decides it: the sidebar's two views, the Projects grid, a project's
// list, the notifier and the inactivity archive all ask here, so what one says of a session every other says.
//
// Every time is compared as milliseconds: the engine, the hub and MAWS write ISO strings of different precision.
import type { AttentionItem } from '../graph/attention';
import { isBoardItem } from '../attention/board-item';
import { isLaneAItem } from '../attention/lane-a-item';
import { isActionable, waits } from '../attention/kinds';
import { bareOf, isAddress } from '../machine/address';
import { heldWaits, type HeldState, type PersonFacts } from './facts';
import type { Covers, Triage } from './state';

export const QUIET_MS = 3 * 86_400_000;

export type Place = 'none' | 'attention' | 'working' | 'snoozed' | 'completed';

export interface Placed {
  place: Place;
  quiet: boolean; // listed under Snoozed for its silence, not by an act
  why: 'blocked' | 'error' | 'reminder' | 'addressed' | null; // why it needs the person; null in any other place
  since: number | null; // when that began
  wakesAt: number | null; // a snooze's end
  changesAt: number | null; // the next moment at which time alone can move it; null, none
}

/** A wait, by its occurrence. */
export interface Wait { id: string; at: string; dialog?: string }

export interface PlaceInput {
  archived: boolean;
  pinned: boolean;
  waits: readonly Wait[];
  errorAt: string | null; // a turn ended in an error, and the person has not prompted since
  addressedAt: string | null;
  promptAt: string | null;
  lookAt: string | null;
  running: boolean | null; // a turn, or background work; null, not known
  activeAt: number | null; // the session's last activity; null, not known
  triage: Triage | null;
  // The session on screen keeps its place until another is shown: since when it is, the previous look and the address it opened on.
  shown?: { at: number; lookAt: string | null; addressedAt: string | null };
}

const ms = (time: string | null | undefined): number => {
  const at = time == null ? Number.NaN : Date.parse(time);
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
};
const later = (...times: (string | null | undefined)[]): string | null => times.reduce<string | null>((a, b) => (ms(b) > ms(a) ? b! : a), null);
const known = (at: number): number | null => (Number.isFinite(at) ? at : null);

/** Whether there is a wait the person did not put away. */
function uncovered(input: PlaceInput, covers: Covers): boolean {
  const covered = new Set(covers.waits);
  // A bridge can vouch for the same dialog at the terminal, never for a different request id. A dialog seen
  // only at the terminal can account for at most one request when the bridge comes back.
  return input.waits.some(({ id, dialog }) => {
    if (covered.has(id) || covered.has(`bridge:${id}`)) return false;
    return dialog === undefined || !covered.delete(dialog);
  });
}

// An act that knew of a standing error covers every error up to its own time: the live stream and the file time one
// failure a moment apart.
const errorUncovered = ({ errorAt }: PlaceInput, { at, covers }: Triage): boolean =>
  errorAt !== null && (covers.errorAt === null || ms(errorAt) > Math.max(ms(covers.errorAt), ms(at)));

/** Whether the person's act still stands in time: its end has not come, and they have not prompted the session since. */
const stands = (triage: Triage, promptAt: string | null, now: number): boolean =>
  (triage.state === 'completed' || (triage.state === 'snoozed' && (triage.until === null || ms(triage.until) > now))) && ms(promptAt) <= ms(triage.at);

export function placeOf(input: PlaceInput, now: number): Placed {
  const { triage, shown } = input;
  const placed = (place: Place, more: Partial<Placed> = {}): Placed => ({ place, quiet: false, why: null, since: null, wakesAt: null, changesAt: null, ...more });
  if (input.archived) return placed('none');

  const at = ms(triage?.at);
  const prompted = ms(input.promptAt);
  // Said while the session is on screen, it is being read: it moves nothing under the eyes.
  const addressed = shown !== undefined && ms(input.addressedAt) > shown.at ? ms(shown.addressedAt) : ms(input.addressedAt);
  const raised = triage !== null && (uncovered(input, triage.covers) || errorUncovered(input, triage));
  const until = triage?.state === 'snoozed' && triage.until !== null ? ms(triage.until) : null;
  const standing = triage !== null && !raised && stands(triage, input.promptAt, now);

  if (triage?.state === 'snoozed' && standing) return placed('snoozed', { wakesAt: until, changesAt: until });
  if (triage?.state === 'completed' && standing && addressed <= (triage.covers.addressedAt === null ? at : ms(triage.covers.addressedAt))) return placed('completed');

  if (input.waits.length > 0) return placed('attention', { why: 'blocked', since: known(Math.min(...input.waits.map((wait) => ms(wait.at)))) });
  if (input.errorAt !== null) return placed('attention', { why: 'error', since: known(ms(input.errorAt)) });

  // A snooze ran out, and the person has not answered the session since they put it away: the reminder they asked for.
  const reminded = until !== null && until <= now && prompted <= at ? until : Number.NEGATIVE_INFINITY;
  const happened = Math.max(input.activeAt ?? Number.NEGATIVE_INFINITY, prompted, reminded, triage?.state === 'open' ? at : Number.NEGATIVE_INFINITY);
  const goesQuiet = !input.pinned && input.running === false && Number.isFinite(happened) ? happened + QUIET_MS : null;
  if (goesQuiet !== null && goesQuiet <= (shown?.at ?? now)) return placed('snoozed', { quiet: true });
  const changesAt = goesQuiet !== null && goesQuiet > now ? goesQuiet : null;

  const met = Math.max(ms(shown === undefined ? input.lookAt : shown.lookAt), prompted);
  const moved = triage?.state === 'open' ? ms(triage.covers.addressedAt) : Number.NEGATIVE_INFINITY;
  if (reminded > met) return placed('attention', { why: 'reminder', since: reminded, changesAt });
  if (addressed > met && addressed > moved) return placed('attention', { why: 'addressed', since: addressed, changesAt });
  return placed('working', { changesAt });
}

/** What an act made with this in front of the person covers. A wake by hand covers nothing (`COVERS_NOTHING`). */
export const coversOf = (input: Pick<PlaceInput, 'waits' | 'addressedAt' | 'errorAt'>): Covers => ({
  waits: input.waits.flatMap(({ id, dialog }) => dialog === undefined ? [id] : [id, `bridge:${dialog}`]),
  addressedAt: input.addressedAt,
  errorAt: input.errorAt,
});

/** Whether the person has the session put away: its finished turns are not told. Its waits are, as any session's. */
export function isAway(triage: Triage | null, person: PersonFacts | undefined, now: number, items: readonly AttentionItem[] = [], held?: HeldState): boolean {
  if (triage === null) return false;
  const record = { archived: false, pinned: false, unread: false, lastSeen: { at: null }, person, held };
  const { place } = placeOf(placeInputOf({ record, items, running: null, activeAt: null, triage }), now);
  return place === 'snoozed' || place === 'completed';
}

/** Whether a snooze is still to end, or ended and the person has not looked since: the session is not to be archived for its age. */
export function owesReminder({ triage, promptAt, lookAt }: Pick<PlaceInput, 'triage' | 'promptAt' | 'lookAt'>, now: number): boolean {
  if (triage?.state !== 'snoozed' || ms(promptAt) > ms(triage.at)) return false;
  return triage.until === null || ms(triage.until) > now || ms(triage.until) > ms(lookAt);
}

// ---- the input, from what a session's readers hold -------------------------------------------------------------------

export interface PlaceSources {
  record: {
    archived: boolean;
    pinned: boolean;
    unread: boolean;
    lastSeen: { at: string | null };
    person?: PersonFacts;
    held?: HeldState;
  };
  items: readonly AttentionItem[]; // the session's, of any state
  running: boolean | null;
  activeAt: number | null;
  triage: Triage | null;
  shown?: PlaceInput['shown'];
}

/** A wait's identity across restarts: its item's, and for a task that may be deferred and come back, when it last asked. */
export const occurrenceOf = (item: Pick<AttentionItem, 'id' | 'stateChangedAt'>): string => {
  const id = isAddress(item.id) ? bareOf(item.id) : item.id;
  return isBoardItem(item.id) ? `${id}@${item.stateChangedAt}` : id;
};

/** What waits for the person's answer. A failed turn is a fact of its own (`errorAt`). */
export function waitsOf(items: readonly AttentionItem[], held: HeldState | undefined): Wait[] {
  const open: Wait[] = [];
  for (const item of items) {
    if (!waits(item) || !isActionable(item) || item.kind === 'error') continue;
    const id = occurrenceOf(item);
    const at = isBoardItem(item.id) ? item.stateChangedAt : item.createdAt;
    // A bridge's synchronous request can be the terminal dialog. Keep both names when the opening times agree,
    // so either feed on its own still knows the occurrence, even when the other is offline.
    const dialog = isLaneAItem(id) && item.kind !== 'async_input' && Number.isFinite(ms(at)) ? `held:${new Date(at).toISOString()}` : undefined;
    open.push({ id, at: Number.isFinite(ms(at)) ? at : '', ...(dialog && { dialog }) });
  }
  if (heldWaits(held)) {
    const since = Number.isFinite(ms(held.since)) ? new Date(ms(held.since)).toISOString() : null;
    const id = `${held.state === 'blocked' && since !== null ? 'blocked' : 'held'}:${since ?? held.what ?? held.state}`;
    if (!open.some((wait) => wait.dialog === id)) open.push({ id, at: since ?? '' });
  }
  return open;
}

export function placeInputOf({ record, items, running, activeAt, triage, shown }: PlaceSources): PlaceInput {
  const { person } = record;
  const promptAt = person?.promptAt ?? null;
  // The live stream knows of failures the transcript does not hold (a turn stopped at a limit). A seen one is retired
  // from the person's list and stays the session's last word until they answer it.
  const failed = later(...items.filter((item) => item.kind === 'error').map((item) => item.createdAt));
  const lookAt = later(record.lastSeen.at, person?.presentAt);
  // A failure that may lie further back than the reader looks stands until the person has looked: what it shows them is
  // all there is to know.
  const maybe = ms(person?.errorUnsure) > ms(lookAt) ? person?.errorUnsure : null;
  const errorAt = later(person?.error?.at, ms(failed) > ms(promptAt) ? failed : null, maybe);
  // Where the transcript's facts are not known, or may have missed a word to the person, it counts as said: the person
  // looks once too often rather than never.
  const addressedAt = person !== undefined ? later(person.addressed?.at, person.unsure) : record.unread && activeAt !== null ? new Date(activeAt).toISOString() : null;
  return {
    archived: record.archived, pinned: record.pinned, waits: waitsOf(items, record.held), errorAt, addressedAt, promptAt,
    lookAt, running, activeAt, triage, ...(shown && { shown }),
  };
}

/** Whether a session belongs in the Attention view at all: a program's own sessions do not, unless one waits or the person put it away. */
export const isScript = (record: { person?: PersonFacts }): boolean => record.person?.script === true;
