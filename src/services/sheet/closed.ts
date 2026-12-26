// A record's previous questions as its machine reads them (the question sheet's C11; docs/doperpowers/specs/
// 2026-11-23-question-sheet-design.md, §3 "A closed question is kept whole"): the list from `state.json`'s `closed`, one
// question whole from `closed/<id>.json`, and a file it captured. Each call reads the disk itself: the model the service
// holds carries only the short form, less what a line draws. One read of the state is enough, as the file of a closing
// is written before the state that names it and never again. The files are few and small beside a session's age, so a
// list opens none of them. No remote caller reaches any of this (service.ts, `registerSheet`).
import { join } from 'node:path';
import { closedLines, closedQuestion, type SheetClosedLine, type SheetClosedQuestion } from '@shared/sheet/closed';
import { SheetQuestionSchema, isVideoHash, type SheetBody } from '@shared/sheet/model';
import { GONE, readBody, readClosedFile } from './files';
import { sheetRoot, stateOf, type RecordIo } from './reader';

/** The record's closed questions as its sheet lists them; null where there is no record here, or none this build reads. */
export async function readClosed(home: string, session: string, io: RecordIo): Promise<SheetClosedLine[] | null> {
  const state = await stateOf(home, session, io);
  return state === null ? null : closedLines(state.closed);
}

/** The question `id` as it stood when it closed, or what the short form has of it; null where the record names no closing of it. */
export async function readClosedQuestion(home: string, session: string, id: string, io: RecordIo): Promise<SheetClosedQuestion | null> {
  if (!SheetQuestionSchema.shape.id.safeParse(id).success) return null; // before any path is made from it
  const state = await stateOf(home, session, io);
  if (state === null || !Object.hasOwn(state.closed, id)) return null;
  return closedQuestion(state.closed, id, await readClosedFile(join(sheetRoot(home), session), id));
}

/** A text or an image the closed question `id` captured, by its hash: only while that question's file names it. A video is no body (C9's E4). */
export async function readClosedBody(home: string, session: string, id: string, ref: string, io: RecordIo): Promise<SheetBody> {
  const closed = await readClosedQuestion(home, session, id, io);
  if (closed?.kept !== 'whole' || isVideoHash({ open: [closed.question] }, ref)) return GONE;
  const reference = closed.question.references.find((candidate) => candidate.sha256 === ref);
  if (reference === undefined) return GONE;
  return readBody(join(sheetRoot(home), session), 'refs', reference.sha256, reference.kind === 'text' ? 'text' : reference.mediaType);
}
