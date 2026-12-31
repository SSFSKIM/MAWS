// What of a sheet's and a task's memory is the owner's unsent words, as the browser keeps them (../drafts.ts): each
// question's draft with the wording it was written against, an entry a question, so two tabs on one sheet keep each their
// own; and a task's note. A picture pasted into an answer waits at the hub for a day (the store inbox's `uploads`), so its
// name is kept with when it was pasted and let go before then.
import * as z from 'zod';
import { EMPTY_MEMORY, type SheetMemory } from '../../../../src/renderer/src/sheet/memory';
import type { TaskMemory } from '../../../../src/renderer/src/task-board/memory';

const PICTURE_MS = 23 * 3_600_000;

const AnswerSchema = z.object({
  draft: z.object({ revision: z.number().int(), picks: z.array(z.string()), text: z.string(), replaces: z.string().optional() }),
  pictures: z.array(z.object({ path: z.string().min(1), at: z.number() })),
  seen: z.number().int().nullable(),
  marked: z.boolean(),
});
type KeptAnswer = z.infer<typeof AnswerSchema>;
const CommentSchema = z.object({ note: z.string().min(1) });

// When each picture was pasted, or first kept: a draft written again does not make its pictures newer
const pasted = new Map<string, number>();

/** A question's draft while it is still to be sent: one the hub has a press of is no longer the owner's to send, though the page holds it until its verdict. */
export function answerOf({ drafts, seen, marked, acts }: SheetMemory, question: string, now = Date.now()): KeptAnswer | null {
  const draft = drafts.get(question);
  if (draft === undefined || (draft.picks.length === 0 && draft.text === '' && draft.images.length === 0)) return null;
  if (acts.some((act) => act.id === question && act.draft === draft && act.stored === true && act.state === 'sending')) return null;
  const { images, ...words } = draft;
  for (const path of images) if (!pasted.has(path)) pasted.set(path, now);
  return { draft: words, pictures: images.map((path) => ({ path, at: pasted.get(path)! })), seen: seen.get(question) ?? null, marked: marked.has(question) };
}

const words = (kept: KeptAnswer | null) => JSON.stringify(kept === null ? null : [kept.draft, kept.pictures]);

/** What a sheet's memory changed of its drafts, by question: null for one no longer to be kept. That a question was seen, or
 * changed, is no change of its draft, which another tab may have written since. */
export function changedAnswers(before: SheetMemory, after: SheetMemory): [question: string, kept: KeptAnswer | null][] {
  if (before.drafts === after.drafts && before.acts === after.acts) return [];
  return [...new Set([...before.drafts.keys(), ...after.drafts.keys()])].flatMap((question): [string, KeptAnswer | null][] => {
    const [was, is] = [answerOf(before, question), answerOf(after, question)];
    return words(was) === words(is) ? [] : [[question, is]];
  });
}

export const keptAnswer = (value: unknown): KeptAnswer | null => AnswerSchema.safeParse(value).data ?? null;

/** A sheet's memory with a draft the browser kept. */
export function withAnswer(memory: SheetMemory = EMPTY_MEMORY, question: string, { draft, pictures, seen, marked }: KeptAnswer, now = Date.now()): SheetMemory {
  const held = pictures.filter(({ at }) => now - at < PICTURE_MS);
  for (const { path, at } of held) pasted.set(path, at);
  return {
    ...memory,
    drafts: new Map(memory.drafts).set(question, { ...draft, images: held.map(({ path }) => path) }),
    seen: seen === null ? memory.seen : new Map(memory.seen).set(question, seen),
    marked: marked ? new Set(memory.marked).add(question) : memory.marked,
  };
}

export const commentOf = (task: TaskMemory | undefined): object | null => (task === undefined || task.note.trim() === '' ? null : { note: task.note });
export const keptComment = (value: unknown): { note: string } | null => CommentSchema.safeParse(value).data ?? null;
