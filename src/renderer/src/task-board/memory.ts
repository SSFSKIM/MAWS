// What a surface holds of the board between renders (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13;
// P11, P12, P13): kept outside the components and handed to them, with every change made by these pure functions, so
// every surface draws and sends alike. Nothing of it is stored in a browser (P11): a reload forgets an unanswered act
// and an unsent note.
//
// An act is a press of Done, Decline or Comment: its line is built from the task as the card shows it (its revision),
// the one field's note and the wake the card showed, under a key the host minted at the press, and is held pending
// under that key until the door answers. A press of Reopen on a closed card (the Task Board's B6, §28) is an act too:
// its line names the revision the card shows and carries the note as its reason, and no wake. No answer, `busy` or `failed`: the same line is offered again, the same bytes
// under the same key, which the door makes the same act. A verdict ends it, and a new press is a new act under a new
// key. A `seen` goes for a deliberate act of the person's on the card, never for an address (P13), and once a viewing:
// a viewing begins when the person chooses the card (a row's press, or an address that opens it), which the component
// says with `viewing`, and what calls `opened` is the component's to say too. Beginning a viewing writes nothing.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, Y13, Y32, Y35; K38 to K41): a
// task's draft holds the files the person chose with the note, in the order chosen: each takes its place at the choice,
// checking, before a byte of it is read, then is attaching, staged or refused. A Done, a Decline or a Comment pressed
// carries the staged ones, a comment then needing no words. A press while one is still checked or attaching waits
// (`queued`), holding what was pressed (the revision, the note, the wake and the files then chosen), and goes as that
// once each of those files is staged, or is let go if one of them is refused or taken out. A line with files the door's
// connection cannot take now is held (`held`), unsent under its key, until one can. The door's `file-missing` clears the
// draft's files and keeps the note; an applied act clears both.
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L19, L20, L23; K50): a press of a
// Defer's choice is an act too, its line built from the task's revision, the note, the day chosen (or none) and the wake
// the surface resolved for it, and a press of Move to Open is an `undefer`, naming the task alone. A deferral carries the
// note and no file: applied, the note goes and the draft's files stay on the card for the act that takes them. Move to
// Open carries nothing of the draft: applied, or answered `open` (no deferral stood), nothing of the draft goes and
// nothing is said.
//
// The Task Board's B8, M6 (§47, L39; K57): a press of Dismiss is an act too, its line built from the task's revision and
// the note, and no wake and no file. Applied, it goes as a done does; refused, the note is kept as for a done.
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, S3, S4): on a board of several
// machines a task's memory is kept under its key (`taskKey`, `<ref>/<id>`), and a board of one with no machine keeps it
// under the id alone, as before. A key is never a line's task: each function that builds a line looks the memory up by
// the key (`at`, the task's id where none is named) and writes the task's own id on the line. A press made at a store's
// hub is drawn from its part, whoever made it; the memory keeps only what was done with its answer, by its key: that it
// was folded, and that its note was closed.
//
// H7's M3 (S5, S11): a press on a store's host holds the task's pending act while the host's `press` has not settled, as
// a door's call does. Recorded, or of unknown arrival, what its line carried leaves the field and stays with the press
// (`recorded`); refused at the hub's intake, it is a door's call refused whole (`answered`, `actTrouble`). Its answer,
// days later perhaps, is folded once by its mark (`fold`), and never into what the person typed since.
import type { AttachedStageResult } from '@shared/attached-files/host';
import { heldName, nameFor } from '@shared/attached-files/names';
import type { AttachedCheck } from '@shared/attached-files/stage';
import { extensionOf, type AttachedKind } from '@shared/attached-files/kinds';
import type { StorePress } from '@shared/store-host/host';
import { receiptOf, refOfKey } from '@shared/task-board/presses';
import { commentLine, declineLine, deferLine, dismissLine, doneLine, reopenLine, seenLine, undeferLine, type LineFile } from '@shared/task-board/lines';
import { deferralShown, type BoardActLine, type BoardActResult, type BoardDeferVerdict, type BoardDismissVerdict, type BoardFile, type BoardFileMissing, type BoardReopenVerdict, type BoardTask, type BoardUndeferStale, type BoardVerdict } from '@shared/task-board/model';

/** Why a chosen file was not staged (K38): of no kind the board takes, past its bound, the store full, or anything else. */
export type DraftRefusal = 'duplicate' | 'kind' | 'too-large' | 'full' | 'failed';

/** A file the person chose for a task's next act (B7's Y32), by a reference of the draft's own: two may hold one file's bytes. */
export type DraftFile =
  // chosen, its bytes not yet read; `bare`: its name a numbered stem (a paste's, or a name with nothing usable left),
  // given its kind's extension once read
  | { ref: string; name: string; kind: null; state: 'checking'; bare: boolean }
  | { ref: string; name: string; kind: AttachedKind; state: 'attaching' }
  | { ref: string; name: string; kind: AttachedKind; state: 'staged'; file: BoardFile }
  | { ref: string; name: string; kind: AttachedKind | null; state: 'refused'; why: DraftRefusal };

/** The most files an act carries (the set's version 7), and so the most a draft holds that are not refused. */
export const DRAFT_FILES_MAX = 8;

export type FileAct = 'done' | 'decline' | 'comment';

/**
 * An act pressed while some of the draft's files were still checked or attaching (B7): what the person pressed, under the
 * key minted at the press — the revision the card showed, the note, the wake, and the files then chosen (`refs`, in the
 * draft's order), which the line carries once each is staged.
 */
export interface QueuedAct {
  act: FileAct;
  key: string;
  refs: readonly string[];
  revision: number;
  text: string;
  wake: boolean | null;
}

export interface TaskMemory {
  note: string; // the one field's text (K8): on a closed card, the reason for a Reopen (B6's K26)
  wake: boolean | null; // the box as the person left it, null while untouched
  files: readonly DraftFile[]; // B7: the files chosen for the next act, in the order chosen
  day?: string; // H8 (T7): the day of a store's deferral the person took back, or that never arrived, which the menu's date field starts at
  queued: QueuedAct | null; // B7: an act pressed while some of its files were checked or attaching
  // `held` (B7's Y35): a line with files the connection cannot take now, kept unsent under its key until one can
  pending: { key: string; line: BoardActLine; state: 'sending' | 'not-sent' | 'held' } | null;
  verdict: BoardVerdict | BoardReopenVerdict | BoardDeferVerdict | BoardUndeferStale | BoardDismissVerdict | BoardFileMissing | null; // what the door answered the last act, to be read
  // the last act the door did not apply, as the card says it (`actTrouble`): kept with the draft, so a card mounted anew
  // after an act sent while the person was elsewhere says what a card left open would have
  trouble: ActTrouble | null;
  seen: number | null; // the seq a `seen` was sent for in this viewing (P13), null while this viewing has sent none
}

export interface BoardMemory {
  tasks: Readonly<Record<string, TaskMemory>>; // by the task's key (H7's S3): its id on a board of one with no machine
  second: readonly { task: string; state: 'done' | 'declined' | 'withdrawn' | 'open' }[]; // K15's notes, an act that came second (B6's K28: a Reopen of a task already open), by the task's key
  // H7's S4: what was done with a store's press's answer, by its mark (`pressMark`): folded once, its note closed by the
  // person, or (an applied one) seen shown by the copy, after which its acknowledgment is never drawn again (M3)
  presses?: Readonly<Record<string, PressKept>>;
}

/** Why the task's last act was not applied, under its key: the door's or the host's words, whether they say no act can be sent, and whether the door answered at all (a `failed` call's answer may have been lost after the door applied it). */
export interface ActTrouble {
  key: string;
  message: string;
  cannot: boolean;
  answered: boolean;
}

/** What the memory keeps of a store's press (H7's S4, M3): `folded` its answer, `closed` its note, `shown` its applied act
 *  seen in the copy. Each is kept for the page's life; `closed` and `shown` are never taken back. */
export type PressKept = 'folded' | 'closed' | 'shown';

export const EMPTY_TASK_MEMORY: TaskMemory = { note: '', wake: null, files: [], queued: null, pending: null, verdict: null, trouble: null, seen: null };
export const EMPTY_BOARD_MEMORY: BoardMemory = { tasks: {}, second: [] };

/** A task's memory, or an untouched one. */
export const taskMemory = (memory: BoardMemory, task: string): TaskMemory => memory.tasks[task] ?? EMPTY_TASK_MEMORY;

const withTask = (memory: BoardMemory, task: string, changes: Partial<TaskMemory>): BoardMemory => ({ ...memory, tasks: { ...memory.tasks, [task]: { ...taskMemory(memory, task), ...changes } } });

/**
 * The wake choice (P12, K9), whole: `box` is the checkbox as drawn (null: none), `wake` what a line carries. A box is
 * drawn for an asker that is stopped and that this Mac would wake (sminos's `woken`, a thread to wake and a project
 * whose notice would wake it, as the door's table reads it), and for a MAWS-run asker whose process is gone where the
 * surface's host says MAWS wakes one; ticked on a blocking task and clear on any other until the person moves it.
 * Where no box is drawn the line carries null, there being nothing to choose (running, held, ended, unknown, threadless,
 * gone in a terminal), but for a MAWS-run asker that is gone where MAWS does not wake: `false`, so the outcome stores
 * the card's "next opened" and no later reader starts that session for it.
 */
export function wakeChoice(task: BoardTask, memory: TaskMemory | undefined, wakesMawsSessions: boolean): { box: boolean | null; wake: boolean | null } {
  const { target } = task;
  const box = () => {
    const ticked = memory?.wake ?? task.class === 'blocking';
    return { box: ticked, wake: ticked };
  };
  if (target.runner === 'maws' && target.state === 'gone') return wakesMawsSessions ? box() : { box: null, wake: false };
  if (target.state === 'stopped' && target.wake === 'woken' && target.thread !== null && target.project !== null) return box();
  return { box: null, wake: null };
}

/** The files a line names: the draft's staged ones, in the order chosen, by the id staged and the name given (B7). */
export const lineFiles = (kept: TaskMemory): LineFile[] => kept.files.flatMap((file) => (file.state === 'staged' ? [{ id: file.file.id, name: file.name }] : []));

/** Whether a line names files (B7): such a line goes out only over a connection that takes them (Y35). */
export const carriesFiles = (line: BoardActLine): boolean => 'files' in line && line.files !== undefined && line.files.length > 0;

/** The acts a press makes a line of: B2's three, B6's reopen, and B8's defer, undefer and dismiss. */
export type PressedAct = FileAct | 'reopen' | 'defer' | 'undefer' | 'dismiss';

/**
 * A press of an act on the task as the card shows it: its line, under the key the host minted, and the memory with the
 * line pending. A task with a line pending is offered that line again as it was pressed, whatever the card has become.
 * A reopen carries no wake, there being nobody to wake (B6's W2): `wake` is not read for it. A done, a decline and a
 * comment carry the draft's staged files, and a line with none is the line of before B7 byte for byte. A defer (B8)
 * carries the note, `until` (the day chosen, or null for no date) and `wake`, and no file; an undefer names the task
 * alone. A dismiss (B8's M6) carries the revision and the note alone: no wake, there being nobody to tell, and no file.
 * `names` (the hosted store's H8, T7): a defer and an undefer name the deferral `task` shows, or null for none.
 */
export function press(memory: BoardMemory, task: BoardTask, act: PressedAct, key: string, wake: boolean | null, until: string | null = null, at = task.id, names = false): { memory: BoardMemory; line: BoardActLine } {
  const kept = taskMemory(memory, at);
  if (kept.pending !== null) return { memory: withTask(memory, at, { pending: { ...kept.pending, state: 'sending' } }), line: kept.pending.line };
  const shown = names ? { deferral: deferralShown(task) } : {};
  const line =
    act === 'reopen'
      ? reopenLine({ key, task: task.id, revision: task.revision, text: kept.note })
      : act === 'defer'
        ? deferLine({ key, task: task.id, revision: task.revision, text: kept.note, until, wake, ...shown })
        : act === 'undefer'
          ? undeferLine({ key, task: task.id, ...shown })
          : act === 'dismiss'
            ? dismissLine({ key, task: task.id, revision: task.revision, text: kept.note })
            : actLine(act, key, task.id, task.revision, kept.note, wake, lineFiles(kept));
  return { memory: withTask(memory, at, { pending: { key, line, state: 'sending' }, verdict: null, queued: null }), line };
}

// A done's, a decline's or a comment's line; one with no files is the line of before B7 byte for byte
function actLine(act: FileAct, key: string, task: string, revision: number, text: string, wake: boolean | null, files: LineFile[]): BoardActLine {
  const fields = { key, task, text, wake, ...(files.length > 0 && { files }) };
  return act === 'done' ? doneLine({ ...fields, revision }) : act === 'decline' ? declineLine({ ...fields, revision }) : commentLine(fields);
}

// The task whose pending act is under `key`: the one at `at` where it is given, else the first that holds it
const pendingAt = (memory: BoardMemory, key: string, at: string | undefined): string | undefined =>
  at !== undefined ? (memory.tasks[at]?.pending?.key === key ? at : undefined) : Object.keys(memory.tasks).find((id) => memory.tasks[id]!.pending?.key === key);

/**
 * The door's verdict for a key in an answered call: among the verdicts, a reopen's in `reopened` (B6's W12), a defer's
 * or an undefer's in `deferred` (B8's L15), an undefer's `stale` in `undeferStale` (H8's T7), or a dismiss's in `dismissed` (B8's L36).
 */
export function verdictFor(result: BoardActResult, key: string): BoardVerdict | BoardReopenVerdict | BoardDeferVerdict | BoardUndeferStale | BoardDismissVerdict | undefined {
  if (!result.ok) return undefined;
  const ofKey = (candidate: { key: string }) => candidate.key === key;
  return result.verdicts.find(ofKey) ?? result.reopened?.find(ofKey) ?? result.deferred?.find(ofKey) ?? result.undeferStale?.find(ofKey) ?? result.dismissed?.find(ofKey);
}

/**
 * What the door's answer for a pending act leaves (K12, K15). Applied: the note, the draft's files and the pending act
 * go, the verdict stays to be read; but a deferral applied leaves the draft's files, which it did not carry, and Move to
 * Open, applied or answered `open`, leaves the note and the files and says nothing (B8's L23); a dismissal applied goes
 * as a done does (§47). A `file-missing` (B7's Y21, K39): the pending act and the draft's files go, the note
 * stays, and the refusal is the verdict to be read. Stale, closed, unknown, refused: the pending act goes, the note and the verdict stay, and a
 * `closed` adds K15's note; so does a reopen's `open` (B6's K28), the task being open already. No verdict for the key
 * (busy, failed, nothing of it heard): the act reads `not-sent` under the same key, to be offered again. A call refused
 * whole (`refused`): the door will never take that line, so it goes with no verdict, and the note stays for a new press.
 * `at`, where given, is the task's key the line was pressed under (H7's S3): only that task's pending act is answered,
 * since two parts' hosts may mint one key.
 */
export function answered(memory: BoardMemory, key: string, result: BoardActResult, at?: string): BoardMemory {
  const task = pendingAt(memory, key, at);
  if (task === undefined) return memory;
  const { pending } = memory.tasks[task]!;
  if (!result.ok) return result.why === 'refused' ? withTask(memory, task, { pending: null }) : withTask(memory, task, { pending: { ...pending!, state: 'not-sent' } });
  const verdict = verdictFor(result, key);
  const act = pending!.line.act;
  if (verdict === undefined && result.fileMissing?.includes(key) && (act === 'done' || act === 'decline' || act === 'comment')) {
    const missing: BoardFileMissing = { v: 1, key, act, verdict: 'refused', reason: 'file-missing' };
    return withTask(memory, task, { pending: null, files: [], verdict: missing });
  }
  if (verdict === undefined) return withTask(memory, task, { pending: { ...pending!, state: 'not-sent' } });
  if (verdict.act === 'undefer' && (verdict.verdict === 'applied' || verdict.verdict === 'open')) return withTask(memory, task, { pending: null, verdict });
  if (verdict.verdict === 'applied') return withTask(memory, task, verdict.act === 'defer' ? { note: '', pending: null, verdict } : { note: '', files: [], pending: null, verdict });
  return seconded(withTask(memory, task, { pending: null, verdict }), task, verdict);
}

/** K15's note for a verdict that says the act came second: a `closed` names how the task closed, and a reopen's `open`
 *  that it was open already (B6's K28). It takes the place of the task's note before; any other verdict adds none. */
function seconded(memory: BoardMemory, at: string, verdict: { verdict: string; state?: string }): BoardMemory {
  const { state } = verdict;
  const second = verdict.verdict === 'open' ? 'open' : verdict.verdict === 'closed' && (state === 'done' || state === 'declined' || state === 'withdrawn') ? state : null;
  return second === null ? memory : { ...memory, second: [...memory.second.filter((entry) => entry.task !== at), { task: at, state: second }] };
}

/**
 * The task's trouble after the door's answer to `line`: none once a call was answered whole; otherwise why, whether it
 * says no act can be sent (`cannot`), and whether the door answered at all. A `failed` call is not answered, and nor is
 * a retry of a key whose answer was lost before, whatever the retry is told: it says only that the retry applied nothing.
 */
export function actTrouble(memory: BoardMemory, line: BoardActLine, result: BoardActResult, cannot: boolean, at: string = line.task): BoardMemory {
  const { trouble } = taskMemory(memory, at);
  if (result.ok) return trouble === null ? memory : withTask(memory, at, { trouble: null });
  const lost = trouble?.key === line.key && !trouble.answered;
  return withTask(memory, at, { trouble: { key: line.key, message: result.message, cannot, answered: result.why !== 'failed' && !lost } });
}

/**
 * The pending act that was not sent, or that was held (B7's Y35), offered again as the same line under the same key
 * (P11); null where none waits.
 */
export function again(memory: BoardMemory, task: string): { memory: BoardMemory; line: BoardActLine } | null {
  const { pending } = taskMemory(memory, task);
  if (pending === null || pending.state === 'sending') return null;
  return { memory: withTask(memory, task, { pending: { ...pending, state: 'sending' } }), line: pending.line };
}

/** A viewing of the task's card begins: the person chose it (a row's press, or an address that opens it). Writes nothing. */
export const viewing = (memory: BoardMemory, task: string): BoardMemory => (taskMemory(memory, task).seen === null ? memory : withTask(memory, task, { seen: null }));

/**
 * The `seen` for a card the person opened by an act of their own (P13): a line naming `seq`, the read the card was
 * drawn from, for a task that reads Updated and whose viewing has sent none, under the key the host minted, else null.
 * Once a viewing, whatever `seq` the board has moved to since. The memory it answers records the `seen`; a surface
 * keeps it once the door applied the line, so a `seen` that fails leaves the memory as it was and goes at the next
 * such act.
 */
export function opened(memory: BoardMemory, task: BoardTask, seq: number, key: string, at = task.id): { memory: BoardMemory; line: BoardActLine | null } {
  if (!task.updated || taskMemory(memory, at).seen !== null) return { memory, line: null };
  return { memory: withTask(memory, at, { seen: seq }), line: seenLine({ key, task: task.id, seq }) };
}

/**
 * The pending line under `key` held (B7's Y35): it names files and the connection a line would go out on cannot take
 * them now, so it is not sent, and stays under its key, as it was, until one can. `at`: as `answered`'s.
 */
export function hold(memory: BoardMemory, key: string, at?: string): BoardMemory {
  const task = pendingAt(memory, key, at);
  if (task === undefined) return memory;
  return withTask(memory, task, { pending: { ...memory.tasks[task]!.pending!, state: 'held' } });
}

const notRefused = (kept: TaskMemory): number => kept.files.filter((file) => file.state !== 'refused').length;

// The first `<stem>-<n>` that no name in `taken` is, with or without an extension
function numbered(stem: string, taken: readonly string[]): string {
  for (let n = 1; ; n += 1) {
    const name = `${stem}-${n}`;
    if (!taken.some((other) => other === name || other.startsWith(`${name}.`))) return name;
  }
}

/**
 * A file the person chose for the task's next act (B7's Y32, K38), its place taken at the choice, before a byte of it is
 * read: `checking`, under the name chosen held to Y5 and distinct among the draft's, or, for a paste (`given` null) or
 * a name with nothing usable left, a numbered stem (`pasted-<n>`, `file-<n>`) that is given its kind's extension once
 * read. A draft already holding DRAFT_FILES_MAX files that are not refused takes no more: the memory is answered as it
 * was, and the surface reads and sends nothing of that file.
 */
export function attach(memory: BoardMemory, task: string, ref: string, given: string | null): BoardMemory {
  const kept = taskMemory(memory, task);
  if (notRefused(kept) >= DRAFT_FILES_MAX) return memory;
  const taken = kept.files.map((file) => file.name);
  const own = given === null ? null : heldName(given);
  const file: DraftFile = own === null ? { ref, name: numbered(given === null ? 'pasted' : 'file', taken), kind: null, state: 'checking', bare: true } : { ref, name: nameFor(given, null, taken), kind: null, state: 'checking', bare: false };
  return withTask(memory, task, { files: [...kept.files, file] });
}

/**
 * What the surface's check found of a file still checking: attaching where it passed, refused with why where it did
 * not, and refused `failed` where its bytes could not be read (`check` null). A bare name gains its kind's extension.
 * Nothing for a file no longer in the draft, or checked before.
 */
export function checked(memory: BoardMemory, task: string, ref: string, check: AttachedCheck | null): BoardMemory {
  const kept = taskMemory(memory, task);
  const chosen = kept.files.find((file) => file.ref === ref);
  if (chosen === undefined || chosen.state !== 'checking') return memory;
  const kind = check?.kind ?? null;
  const others = kept.files.filter((file) => file !== chosen).map((file) => file.name);
  const name = chosen.bare && kind !== null ? nameFor(`${chosen.name}.${extensionOf(kind)}`, kind, others) : chosen.name;
  const next: DraftFile = check === null ? { ref, name, kind: null, state: 'refused', why: 'failed' } : check.ok ? { ref, name, kind: check.kind, state: 'attaching' } : { ref, name, kind: check.kind, state: 'refused', why: check.why };
  return withTask(memory, task, { files: kept.files.map((file) => (file === chosen ? next : file)) });
}

/** What became of an attaching file's staging: staged with the id its bytes are kept under, or refused. Nothing for a file no longer in the draft. */
export function staged(memory: BoardMemory, task: string, ref: string, result: AttachedStageResult): BoardMemory {
  const kept = taskMemory(memory, task);
  const attaching = kept.files.find((file) => file.ref === ref);
  if (attaching === undefined || attaching.state !== 'attaching') return memory;
  const { name, kind } = attaching;
  // A store press names each digest once, even when the same bytes were chosen under two names.
  let next: DraftFile;
  if (!result.ok) next = { ref, name, kind, state: 'refused', why: result.why };
  else if (refOfKey(task).machine !== null && kept.files.some(file => file.state === 'staged' && file.file.id === result.file.id)) next = { ref, name, kind, state: 'refused', why: 'duplicate' };
  else next = { ref, name, kind, state: 'staged', file: { id: result.file.id, name, kind: result.file.kind, bytes: result.file.bytes } };
  return withTask(memory, task, { files: kept.files.map((file) => (file === attaching ? next : file)) });
}

/** A file taken out of the draft (K38's Remove). */
export function detach(memory: BoardMemory, task: string, ref: string): BoardMemory {
  const kept = taskMemory(memory, task);
  return kept.files.some((file) => file.ref === ref) ? withTask(memory, task, { files: kept.files.filter((file) => file.ref !== ref) }) : memory;
}

/**
 * An act pressed while some of the draft's files are checked or attaching: it waits for them, holding what was pressed
 * under the key minted at the press — the revision the card shows, the note, the wake, and every file then chosen and
 * not refused.
 */
export function queue(memory: BoardMemory, task: BoardTask, act: FileAct, key: string, wake: boolean | null, at = task.id): BoardMemory {
  const kept = taskMemory(memory, at);
  const refs = kept.files.flatMap((file) => (file.state === 'refused' ? [] : [file.ref]));
  return withTask(memory, at, { queued: { act, key, refs, revision: task.revision, text: kept.note, wake } });
}

/**
 * Where a waiting press stands: `wait` while a file it waits for is checked or attaching; `go` once each is staged;
 * `drop` where one was refused or taken out, since the act would not carry what the person pressed it with; null where
 * none waits.
 */
export function queuedState(kept: TaskMemory): 'wait' | 'go' | 'drop' | null {
  if (kept.queued === null) return null;
  const waited = kept.queued.refs.map((ref) => kept.files.find((file) => file.ref === ref));
  if (waited.some((file) => file === undefined || file.state === 'refused')) return 'drop';
  return waited.some((file) => file!.state !== 'staged') ? 'wait' : 'go';
}

/**
 * A waiting press whose files are all staged, as it was pressed: its line, under its key, carrying exactly the files it
 * waited for in the draft's order, and the memory with that line pending; null while it does not stand at `go`. `at` is
 * the task's key in the memory (H7's S3), and the line names the task's own id.
 */
export function pressQueued(memory: BoardMemory, at: string): { memory: BoardMemory; line: BoardActLine } | null {
  const kept = taskMemory(memory, at);
  const { queued } = kept;
  if (queued === null || kept.pending !== null || queuedState(kept) !== 'go') return null;
  const files = kept.files.flatMap((file) => (file.state === 'staged' && queued.refs.includes(file.ref) ? [{ id: file.file.id, name: file.name }] : []));
  const line = actLine(queued.act, queued.key, refOfKey(at).task, queued.revision, queued.text, queued.wake, files);
  return { memory: withTask(memory, at, { pending: { key: queued.key, line, state: 'sending' }, verdict: null, queued: null }), line };
}

/** A waiting press let go. */
export const unqueue = (memory: BoardMemory, task: string): BoardMemory => (taskMemory(memory, task).queued === null ? memory : withTask(memory, task, { queued: null }));

/** H7's S4: where the memory keeps what was done with a press: its machine's ref and the press's key at its hub, since
 *  each machine's hub keys its own presses. A host is handed the press's own key. */
export const pressMark = (machine: string, press: string): string => `${machine}/${press}`;

/** H7's M3: a store's applied press seen in the copy, by its mark: its acknowledgment is retired for good, so a later act
 *  of the task that moves the copy on (a Done after a Reopen, a deferral after a Move to Open) never brings it back. */
export const settlePress = (memory: BoardMemory, mark: string): BoardMemory => (memory.presses?.[mark] === 'shown' ? memory : { ...memory, presses: { ...memory.presses, [mark]: 'shown' } });

/** H7's S4: a store's press's note closed by the person, by its mark (`pressMark`); it stays closed for the page's life. */
export const closePress = (memory: BoardMemory, mark: string): BoardMemory => ({ ...memory, presses: { ...memory.presses, [mark]: 'closed' } });

/**
 * H7's M3 (S5): the pending act under `key` at `at`, pressed at a store's hub, was recorded there or its arrival is not
 * known: it ends, and what its line carried leaves the field and stays with the press: a done's, a decline's and a
 * comment's note and files, a deferral's, a reopen's and a dismissal's note (B8's L23), a Move to Open nothing. The
 * task's trouble goes, as an answered call's does. Nothing where the task holds no pending act under the key.
 */
export function recorded(memory: BoardMemory, key: string, at: string): BoardMemory {
  const { pending } = taskMemory(memory, at);
  if (pending?.key !== key) return memory;
  const { act } = pending.line;
  const carried: Partial<TaskMemory> = act === 'undefer' || act === 'seen' ? {} : act === 'defer' ? { note: '', day: undefined } : act === 'reopen' || act === 'dismiss' ? { note: '' } : { note: '', files: [] };
  return withTask(memory, at, { pending: null, verdict: null, trouble: null, ...carried });
}

/**
 * H7's M3 (S5, S7, S11): a store's press of the task at `at`, answered (or `lost`, H8's, which is as not applied), folded once by its mark (`pressMark`); the
 * memory as it was where it is marked already, or not answered, or a `seen`, whose answer is never folded. Applied (an
 * undefer's `open` among it): marked, and nothing else changes. Not applied (any other verdict, a receipt this build
 * cannot read, a machine's refusal, the hub's end): marked, and the note its line sent goes back into the field where
 * the field is empty and no act of the task holds it (none pending, sending or held, none queued for its files); where
 * not, it stays with the press's note on the card. Its files are not given back. A `closed`, and a reopen's `open`, add
 * K15's note, as a door's do. The hub's `cancelled` is the person's own act: where its note went back, or it carried
 * none, it is closed at once, and says nothing; its deferral's day, and a `lost` one's, goes back to the menu's date field (H8's T7). A press whose line is still the task's pending one (its call to the
 * host not yet answered) is not folded until that claim is released; any other press is folded as it comes.
 */
export function fold(memory: BoardMemory, mark: string, at: string, press: StorePress<BoardActLine>): BoardMemory {
  const { standing } = press;
  if ((standing.state !== 'answered' && standing.state !== 'lost') || memory.presses?.[mark] !== undefined) return memory;
  const line = press.lines?.[0] ?? null;
  const verdict = receiptOf(press); // the one reading the card and the counts make of it too
  if (line?.act === 'seen' || verdict?.act === 'seen') return memory;
  const kept = taskMemory(memory, at);
  // the task's pending line itself, answered before its own call ended: folded once that call releases its claim, so its
  // note goes back after the call's end took it out of the field, not before
  if (line !== null && kept.pending?.key === line.key) return memory;
  const marked = (to: 'folded' | 'closed', next: BoardMemory = memory): BoardMemory => ({ ...next, presses: { ...next.presses, [mark]: to } });
  if (verdict !== null && (verdict.verdict === 'applied' || (verdict.act === 'undefer' && verdict.verdict === 'open'))) return marked('folded');
  const text = line !== null && 'text' in line ? line.text : '';
  const back = text !== '' && kept.note === '' && kept.pending === null && kept.queued === null;
  const cancelled = 'end' in standing && standing.end === 'cancelled';
  const noted = back ? withTask(memory, at, { note: text }) : memory;
  const given = line !== null && (cancelled || standing.state === 'lost') ? dayBack(noted, at, line) : noted;
  const next = verdict === null ? given : seconded(given, at, verdict);
  return marked(cancelled && (back || text === '') ? 'closed' : 'folded', next);
}

/** The day of a deferral that was not made, back in the menu's date field; of any other line, nothing. */
export const dayBack = (memory: BoardMemory, at: string, line: BoardActLine): BoardMemory => (line.act === 'defer' && line.until !== null ? withTask(memory, at, { day: line.until }) : memory);

/** Takes out again what a `fold` gave the task `at` (`before` and `after`: the memory around it), where another window of
 *  the surface had given it first; what the person has changed since stays. */
export function unfold(memory: BoardMemory, mark: string, at: string, before: BoardMemory, after: BoardMemory): BoardMemory {
  const [now, gave, had] = [memory, after, before].map((of) => taskMemory(of, at)) as [TaskMemory, TaskMemory, TaskMemory];
  return closePress(withTask(memory, at, { ...(now.note === gave.note && { note: had.note }), ...(now.day === gave.day && { day: had.day }) }), mark);
}
