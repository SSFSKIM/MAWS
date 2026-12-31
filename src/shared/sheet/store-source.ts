// What the endpoint's `question` kind asks of mawsd (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS3
// and QS9 to QS13; Interfaces, "The machine's side"). mawsd's seam (src/mawsd/question-seam.ts) makes one over the sheet's reader
// and the spine's sheet service. The type lives here, not in src/services/, because the endpoint module imports nothing
// of the services library. No call throws.
import type { SheetMark, SheetModel } from './model';
import { viewItems } from './view';

/**
 * QS4: a record whose view holds no item (no open or hidden question, no queued line, no pending outcome, one marked not
 * delivered among them) is calm, and in no read: its copy leaves the hub at the next sync.
 */
export const sheetCalm = (model: SheetModel): boolean => viewItems(model).length === 0;

/**
 * What MAWS's index holds of a record's session, by the rule the link's summary joins it by (the keeper's, else the storage
 * session's): the engine session it was found under (null: neither is there), and whether it is archived.
 */
export type QuestionIndexed = { session: string | null; archived: boolean };
/**
 * One record of a read: its model as a verified read gave it with that read's `mark` (null: the record has no nonce) and
 * (H8) what the index holds of its session (null: the index could not be read), with the hashes of its open questions'
 * videos the record holds now, or a record this build cannot read, with
 * the keeper its state names (null: none).
 */
export type QuestionSheetRead =
  | { storage: string; is: 'model'; model: SheetModel; mark: SheetMark | null; indexed: QuestionIndexed | null; videos?: readonly string[] }
  | { storage: string; is: 'unreadable'; keeper: string | null; keeperGen: number };

/** QS12: what `sminos sheet version` said, kept for an installed sminos by its `token`; `set` is 4 or more. */
export type QuestionDoorSet = { is: 'set'; set: number; token: string } | { is: 'earlier'; token: string } | { is: 'unknown' };
/** QS13: `sminos sheet version --session`, with the keeper it says it looked at. */
export type QuestionStart = { keeper: string; running: boolean; startSet: number | null };
/**
 * What one verified read of a record holds of some keys: each `queued`, or the record's verdict for the key (the `sent`
 * entry less its `key` and `state`); a key it does not list is absent.
 */
export type QuestionKeys =
  | { is: 'read'; keeper: string; empty: boolean; keys: Record<string, 'queued' | Record<string, unknown>> }
  | { is: 'none' }
  | { is: 'unreadable' }
  | { is: 'busy' };
/** What the door's one run on a press came to, uninterpreted. */
export type QuestionPutRun = { started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string };
/** What saving a fetched file as a record's upload came to (M4, "The named upload"). */
export type QuestionStaged = 'staged' | 'no-record' | 'refused' | 'failed' | 'moved';

/** What a sync needs (M3) and what a press needs (M4). */
export interface QuestionSource {
  /**
   * Outside the spine, reading no record: each record the sheet's root lists with its files' stamp, by storage session;
   * null: no sminos home, or the root could not be listed (a root that is not there under a home that is lists nothing).
   */
  stamps(): Promise<ReadonlyArray<readonly [storage: string, stamp: string]> | null>;
  /** Outside the spine: follows the sheet's root under the sheet's own prune; returns its stop. */
  watch(changed: () => void): () => void;
  /** Outside the spine: the path of `refs/<sha256>` or `videos/<sha256>` in a record that holds it as a regular file, never through a link; null: none. */
  ref(sha256: string): Promise<string | null>;
  /**
   * Loads the spine as an event. Lists the sheet's root and answers for every record listed that is not calm (QS4), each
   * the model a read of this call verified, or the service's last verified one where its files have not moved since;
   * null: no spine, a root that could not be listed, or a record that could not be paired now.
   */
  read(): Promise<QuestionSheetRead[] | null>;
  /** QS12: loads the spine as an event; runs the probe only where the installed sminos is not the one last asked. */
  doorSet(): Promise<QuestionDoorSet>;
  /** QS13: loads the spine as an event; null where the command did not answer. */
  start(storage: string): Promise<QuestionStart | null>;
  /**
   * Loads the spine as an event. One verified read of the record by its storage session exactly: `keeper` the record's;
   * `empty` where it holds no open or hidden question, no pending outcome and no closed entry (the door takes no press
   * on it). `none`: the record's directory is seen not to be there. `unreadable`: a record that is there and this build
   * cannot read. `busy`: anything else that is no verified read (no home, no spine, files that could not be paired). A
   * press's line the step has not judged is in the model's `sent` as queued (M2), so it is listed `queued`.
   */
  keys(storage: string, keys: readonly string[]): Promise<QuestionKeys>;
  /** Loads the spine as an event. Saves a fetched file as the record's upload under `name` (M4, "The named upload"). */
  stage(storage: string, name: string, from: string, judged: { keeper: string; keeperGen: number }): Promise<QuestionStaged>;
  /**
   * Loads the spine as an event. One call of the door with a press's lines, run only where the installed sminos has
   * `token` and `stands`, asked synchronously once the command is found and before it is spawned, is true; false starts
   * nothing.
   */
  put(storage: string, lines: readonly Record<string, unknown>[], judged: { keeper: string; keeperGen: number }, token: string, stands: () => boolean): Promise<QuestionPutRun>;
}
