// What the person does with a session from any list, and taking it back
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state" and "The sidebar"). Each act says in
// a toast what it did, with Undo; ⌘Z undoes the last one still standing while no text field has the keyboard. An act
// covers what the window showed of the session when it was made, so a later question brings the session back and the one
// that was open does not.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { COVERS_NOTHING, type Triage } from '@shared/triage/state';
import { membersOf } from '../fleet-page/roster';
import { ipc } from '../ipc/client';
import { registerWindowUndo } from '../keymap/edit-claimants';
import { openDialog } from '../sessions/dialogs';
import { archiveSession, onAnotherMachine } from '../sessions/record-ops';
import { unreportedNow, unreportedWords } from '../sidebar/unreported';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { titleOf, TOLD } from './copy';
import { coveredNow, inputOf, placesStore } from './places';
import { applyEntries, applyEntry, keyOf, useTriage } from './store';

export interface Undo { title: string; back(): Promise<boolean> } // false: it had changed since
const UNDO_MAX = 20;
let undos: Undo[] = [];

const say = (text: string, undo?: Undo) =>
  toast({ id: 'triage', level: 'info', text, actions: undo === undefined ? [] : [{ label: TOLD.undo, run: () => void takeBack(undo) }], dismissible: true });
const fail = (text: string) => toast({ level: 'danger', text, actions: [], dismissible: true });

function remember(undo: Undo): Undo {
  undos = [...undos, undo].slice(-UNDO_MAX);
  return undo;
}
async function takeBack(undo: Undo): Promise<void> {
  if (!undos.includes(undo)) return;
  undos = undos.filter((other) => other !== undo);
  if (!(await undo.back())) say(TOLD.changedSince(undo.title));
}
/** Says what was done, with an Undo that ⌘Z runs too, for an act on the lists that is made elsewhere (removing projects). */
export const sayUndoable = (text: string, undo: Undo): void => void say(text, remember(undo));
/** The same Undo, as the button of a toast that is the act's own and is said again as more of it is known. */
export function undoable(undo: Undo): { label: string; run(): void } {
  remember(undo);
  return { label: TOLD.undo, run: () => void takeBack(undo) };
}
/** ⌘Z: the last act still to undo; false with none. */
export function undoLast(): boolean {
  const last = undos.at(-1);
  if (last === undefined) return false;
  void takeBack(last);
  return true;
}

// The act this window sees still holding the session where it put it: repeated, it changes nothing. Of another machine's
// session the service cannot tell that by itself.
function standingOf(id: AppSessionId): number | null {
  const kept = useTriage.getState().entries.get(id);
  const placed = placesStore.getState().of.get(id)?.placed;
  return kept !== undefined && placed !== undefined && !placed.quiet && placed.place === kept.state ? kept.revision : null;
}

// The last act on each session that is not answered yet. A row is drawn as if it were made, and it may still be refused.
const underway = new Map<AppSessionId, Promise<boolean>>();
function act(...of: Parameters<typeof make>): Promise<boolean> {
  const [id] = of;
  const made = make(...of);
  const ended = () => {
    if (underway.get(id) === made) underway.delete(id);
  };
  underway.set(id, made);
  void made.then(ended, ended);
  return made;
}
async function make(id: AppSessionId, wanted: Pick<Triage, 'state' | 'until'> & { state: 'snoozed' | 'completed' | 'open' }, covers: Triage['covers'], text: (title: string) => string, unchanged?: (title: string) => string): Promise<boolean> {
  const title = titleOf(id);
  if (useTriage.getState().unavailable) {
    fail(TOLD.older);
    return false;
  }
  const standing = standingOf(id);
  const end = useTriage.getState().begin(id, { ...wanted, at: new Date().toISOString(), covers });
  const input: CommandInput<'triage.act'> = { session: keyOf(id, ipc.localMachine), ...wanted, covers, standing };
  const result = await ipc.invoke('triage.act', input);
  if (!result.ok) {
    end();
    fail(result.error.code === 'unknown_command' ? TOLD.older : result.error.message);
    return false;
  }
  applyEntry(result.value.entry, ipc);
  end();
  if (!result.value.changed) {
    if (unchanged) say(unchanged(title));
    return true;
  }
  const { revision } = result.value.entry;
  say(text(title), remember({
    title,
    back: async () => {
      const undone = await ipc.invoke('triage.undo', { session: keyOf(id, ipc.localMachine), revision });
      if (!undone.ok) {
        fail(undone.error.message);
        return true; // said already
      }
      if (undone.value.entry !== null) applyEntry(undone.value.entry, ipc);
      return undone.value.undone;
    },
  }));
  return true;
}

/** Puts the session away until `until` (ms), or until the person wakes it. */
export const snooze = (id: AppSessionId, until: number | null): Promise<boolean> =>
  act(id, { state: 'snoozed', until: until === null ? null : new Date(until).toISOString() }, coveredNow(id), (title) => TOLD.snoozed(title, until, Date.now()));

export const complete = (id: AppSessionId): Promise<boolean> => act(id, { state: 'completed', until: null }, coveredNow(id), TOLD.completed, TOLD.alreadyCompleted);

/** Back from snoozed, quiet or completed: whatever it said and the person has not read needs attention again. */
export const wake = (id: AppSessionId): Promise<boolean> => act(id, { state: 'open', until: null }, COVERS_NOTHING, TOLD.back);

/** Why the session cannot be moved to Working; null when it can. */
export function workingRefusal(id: AppSessionId): string | null {
  const input = inputOf(id);
  if (input === null) return null;
  return input.waits.length > 0 ? TOLD.waits : input.errorAt !== null ? TOLD.failed : null;
}
/** Files what the session said as dealt with, its transcript staying unread; refused while it waits for an answer. */
export function moveToWorking(id: AppSessionId): Promise<boolean> {
  const refusal = workingRefusal(id);
  if (refusal !== null) {
    say(refusal);
    return Promise.resolve(false);
  }
  return act(id, { state: 'open', until: null }, coveredNow(id), TOLD.toWorking);
}

/** Takes a session put away back to where it needs the person or goes on; one that is not put away has nothing to come back for. */
export function takeBackToAttention(id: AppSessionId): Promise<boolean> {
  const place = placesStore.getState().of.get(id)?.placed.place;
  if (place === 'snoozed' || place === 'completed') return wake(id);
  if (place !== 'attention') {
    const silent = unreportedNow(machineOf(id));
    say(silent.length > 0 ? unreportedWords(silent) : TOLD.nothingNew);
  }
  return Promise.resolve(false);
}

/** Says that a session was archived, with its way back to the list and the place it had. A process that was stopped stays so. */
export function sayArchived(id: AppSessionId, title: string): void {
  say(TOLD.archived(title), remember({
    title,
    back: async () => {
      const result = await ipc.invoke('session.update', { appSessionId: id, patch: { archived: false } });
      if (!result.ok) fail(result.error.message);
      else if (onAnotherMachine(id)) useSessions.getState().noteUnarchived(id);
      return true;
    },
  }));
}

// What waits for the person stays where they see it: a question, an error, a snooze that ran out; not what was only said
const waits = (id: AppSessionId): boolean => {
  const placed = placesStore.getState().of.get(id)?.placed;
  return placed?.place === 'attention' && placed.why !== 'addressed';
};
/** Those a team's completion takes: its lead and the members in Working, as they stand now, and none that waits for the person. */
export function teamToComplete(lead: AppSessionId): AppSessionId[] {
  const { of } = placesStore.getState();
  return [...(waits(lead) ? [] : [lead]), ...membersOf(of, lead).filter((id) => of.get(id)?.placed.place === 'working')];
}

/** Completes a whole team, as one write that covers what was open at the press, with one Undo for all of it. */
export async function completeTeam(lead: AppSessionId): Promise<boolean> {
  const title = titleOf(lead);
  if (useTriage.getState().unavailable) {
    fail(TOLD.older);
    return false;
  }
  const ids = teamToComplete(lead);
  const stays = waits(lead);
  if (ids.length === 0) {
    say(TOLD.teamStays(title));
    return false;
  }
  const at = new Date().toISOString();
  const sessions = ids.map((id) => ({ session: keyOf(id, ipc.localMachine), covers: coveredNow(id), standing: standingOf(id) }));
  const ends = ids.map((id, n) => useTriage.getState().begin(id, { state: 'completed', until: null, at, covers: sessions[n]!.covers }));
  const made = (async () => {
    const result = await ipc.invoke('triage.completeAll', { sessions });
    if (result.ok) applyEntries(result.value.entries, ipc);
    for (const end of ends) end();
    return result;
  })();
  const taken = made.then((result) => result.ok);
  for (const id of ids) underway.set(id, taken);
  const result = await made;
  for (const id of ids) if (underway.get(id) === taken) underway.delete(id);
  if (!result.ok) {
    fail(result.error.code === 'unknown_command' ? TOLD.older : result.error.message);
    return false;
  }
  const acts = result.value.entries.map(({ session, revision }) => ({ session, revision }));
  const text = TOLD.teamCompleted(title, ids.length - (stays ? 0 : 1), stays);
  if (acts.length === 0) {
    say(text);
    return true;
  }
  say(text, remember({
    title,
    back: async () => {
      const undone = await ipc.invoke('triage.undoAll', { acts });
      if (!undone.ok) {
        fail(undone.error.message);
        return true; // said already
      }
      applyEntries(undone.value.entries, ipc);
      if (!undone.value.undone) say(TOLD.teamChanged(title));
      return true;
    },
  }));
  return true;
}

const isCompleted = (id: AppSessionId): boolean => placesStore.getState().of.get(id)?.placed.place === 'completed';

/**
 * Archives the session at once, its process with it, where nothing is under way in it. Where something is, or that cannot
 * be told, the sheet asks first: the engine host decides, in the step that ends the process. A session drawn as completed
 * is archived only once the completion is made and still holds.
 */
export async function archive(id: AppSessionId): Promise<boolean> {
  const title = titleOf(id);
  const completed = isCompleted(id);
  const pending = underway.get(id);
  if (pending !== undefined && (!(await pending) || (completed && !isCompleted(id)))) return false;
  const answer = await archiveSession(id, { unlessWorking: true });
  if (!('archived' in answer)) {
    if (answer.live) openDialog({ kind: 'archive', appSessionId: id });
    else fail('error' in answer ? answer.error : answer.skipped);
    return false;
  }
  sayArchived(id, title);
  return true;
}

/** `⌃X`: complete, and once completed, archive. */
export const completeOrArchive = (id: AppSessionId): Promise<boolean> => (isCompleted(id) ? archive(id) : complete(id));

const TEXT = 'input, textarea, select, iframe, [contenteditable]:not([contenteditable="false"])';
/** Edit › Undo takes back the last act while the keyboard is in no text field. */
export function connectTriageUndo(): () => void {
  const off = registerWindowUndo({
    claims: (active) => undos.length > 0 && active.closest(TEXT) === null,
    undo: () => void undoLast(),
    redo: () => {},
  });
  return () => {
    off();
    undos = [];
  };
}
