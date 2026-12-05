// What the endpoint's `question` kind asks of mawsd (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS3
// and QS9; Interfaces, "The machine's side"). mawsd's seam (src/mawsd/question-seam.ts) makes one over the sheet's reader
// and the spine's sheet service. The type lives here, not in src/services/, because the endpoint module imports nothing
// of the services library. No call throws.
import type { SheetModel } from './model';
import { viewItems } from './view';

/**
 * QS4: a record whose view holds no item (no open or hidden question, no queued line, no pending outcome, one marked not
 * delivered among them) is calm, and in no read: its copy leaves the hub at the next sync.
 */
export const sheetCalm = (model: SheetModel): boolean => viewItems(model).length === 0;

/** One record of a read: its model as a verified read gave it, or a record this build cannot read, with the keeper its state names (null: none). */
export type QuestionSheetRead =
  | { storage: string; is: 'model'; model: SheetModel }
  | { storage: string; is: 'unreadable'; keeper: string | null; keeperGen: number };

/** What a sync needs (M3); a press's calls are M4's. */
export interface QuestionSource {
  /**
   * Outside the spine, reading no record: each record the sheet's root lists with its files' stamp, by storage session;
   * null: no sminos home, or the root could not be listed (a root that is not there under a home that is lists nothing).
   */
  stamps(): Promise<ReadonlyArray<readonly [storage: string, stamp: string]> | null>;
  /** Outside the spine: follows the sheet's root under the sheet's own prune; returns its stop. */
  watch(changed: () => void): () => void;
  /** Outside the spine: the path of `refs/<sha256>` in a record that holds it as a regular file, never through a link; null: none. */
  ref(sha256: string): Promise<string | null>;
  /**
   * Loads the spine as an event. Lists the sheet's root and answers for every record listed that is not calm (QS4), each
   * the model a read of this call verified, or the service's last verified one where its files have not moved since;
   * null: no spine, a root that could not be listed, or a record that could not be paired now.
   */
  read(): Promise<QuestionSheetRead[] | null>;
}
