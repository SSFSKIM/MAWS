// What of a sheet's and a task's memory is the owner's unsent words, as the browser keeps them (../drafts.ts): each
// question's draft with the wording it was written against, and a task's note. A picture pasted into an answer waits at the
// hub for a day (the store inbox's `uploads`), so its name is kept with when it was pasted and let go before then.
import * as z from 'zod';
import type { QuestionDraft } from '@shared/sheet/words';
import { EMPTY_MEMORY, type SheetMemory } from '../../../../src/renderer/src/sheet/memory';
import type { TaskMemory } from '../../../../src/renderer/src/task-board/memory';

const PICTURE_MS = 23 * 3_600_000;

const AnswersSchema = z.array(
  z.object({
    question: z.string().min(1),
    draft: z.object({ revision: z.number().int(), picks: z.array(z.string()), text: z.string(), replaces: z.string().optional() }),
    pictures: z.array(z.object({ path: z.string().min(1), at: z.number() })),
    seen: z.number().int().nullable(),
    marked: z.boolean(),
  }),
);
const CommentSchema = z.object({ note: z.string().min(1) });

// When each picture was pasted, or first kept: a draft written again does not make its pictures newer
const pasted = new Map<string, number>();

export const sameAnswers = (a: SheetMemory, b: SheetMemory): boolean => a.drafts === b.drafts && a.seen === b.seen && a.marked === b.marked && a.acts === b.acts;

/** The drafts still to be sent: one the hub has a press of is no longer the owner's to send, though the page holds it until its verdict. */
export function answersOf({ drafts, seen, marked, acts }: SheetMemory, now = Date.now()): object | null {
  const unsent = [...drafts].filter(([question, draft]) => (draft.picks.length > 0 || draft.text !== '' || draft.images.length > 0) && !acts.some((act) => act.id === question && act.draft === draft && act.stored === true && act.state === 'sending'));
  if (unsent.length === 0) return null;
  return unsent.map(([question, { images, ...draft }]) => ({
    question,
    draft,
    pictures: images.map((path) => {
      if (!pasted.has(path)) pasted.set(path, now);
      return { path, at: pasted.get(path)! };
    }),
    seen: seen.get(question) ?? null,
    marked: marked.has(question),
  }));
}

export function keptAnswers(value: unknown, now = Date.now()): SheetMemory | null {
  const read = AnswersSchema.safeParse(value);
  if (!read.success) return null;
  const drafts = new Map<string, QuestionDraft>();
  for (const { question, draft, pictures } of read.data) {
    const held = pictures.filter(({ at }) => now - at < PICTURE_MS);
    for (const { path, at } of held) pasted.set(path, at);
    drafts.set(question, { ...draft, images: held.map(({ path }) => path) });
  }
  return {
    ...EMPTY_MEMORY,
    drafts,
    seen: new Map(read.data.flatMap(({ question, seen }) => (seen === null ? [] : [[question, seen]]))),
    marked: new Set(read.data.flatMap(({ question, marked }) => (marked ? [question] : []))),
  };
}

export const commentOf = (task: TaskMemory | undefined): object | null => (task === undefined || task.note.trim() === '' ? null : { note: task.note });
export const keptComment = (value: unknown): { note: string } | null => CommentSchema.safeParse(value).data ?? null;
