// What a phone's put says beside its lines (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q1; Y4), as the wire carries it: for each answer and each dismissal, the question's id, its revision and its digest.
// The shape alone, apart from the digest's function (./bind.ts, which re-exports it): the wire's schema module imports
// it, and the local page reads that module, so this file reaches no package the page's build does not resolve.
import * as z from 'zod';
import { SheetLineSchema, SheetQuestionSchema } from './model';

/** One per line of a Send (SEND_MAX_LINES). */
export const SHEET_BOUND_MAX = 50;

/** What a phone's put says beside one answer or one dismissal line: that line's key, and the question as the view gave it. */
export const SheetBoundSchema = z.strictObject({
  key: SheetLineSchema.shape.key,
  id: SheetQuestionSchema.shape.id,
  revision: z.number().int().min(1),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export type SheetBound = z.infer<typeof SheetBoundSchema>;
