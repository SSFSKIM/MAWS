// Questions a session asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md):
// what the local page lists of them beside the sheet's, and what an answer is and comes to. No record holds one: each is
// a request its session's bridge raised, there while the session waits for it.
import * as z from 'zod';
import type { SheetQuestion } from './model';

const Option = z.object({ label: z.string(), description: z.string().nullable(), preview: z.string().nullable() });
export const OpenAskSchema = z.object({
  id: z.string().min(1), // the request event's: its session, its request and which raise of it (RW6)
  session: z.string().min(1), // the engine's session id, which the page's address names
  title: z.string().nullable(),
  subagent: z.string().nullable(), // the subagent that asked, by its id; null: the session itself
  askedAt: z.string(),
  waits: z.boolean(), // the session does nothing more until it is answered
  questions: z.array(z.object({ question: z.string(), header: z.string(), options: z.array(Option), multiSelect: z.boolean() })).min(1),
});
export type OpenAsk = z.infer<typeof OpenAskSchema>;

/** A person's answer: one text per question, in the ask's order, null for one left unanswered; or its dismissal. */
export const AskGivenSchema = z.union([
  z.strictObject({ id: z.string().min(1).max(500), answers: z.array(z.string().max(40_000).nullable()).min(1).max(20) }),
  z.strictObject({ id: z.string().min(1).max(500), dismiss: z.literal(true) }),
]);
export type AskGiven = z.infer<typeof AskGivenSchema>;

/** `gone`: it was answered or closed before; `unsure`: the session may have taken it; `refused`: nothing was sent, and why. */
export const AskAnsweredSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), why: z.enum(['gone', 'unsure']) }),
  z.strictObject({ ok: z.literal(false), why: z.literal('refused'), message: z.string() }),
]);
export type AskAnswered = z.infer<typeof AskAnsweredSchema>;

/** What a person has chosen and typed, a part per question. */
export type AskDraft = readonly { picks: readonly string[]; text: string }[];
export const emptyDraft = (ask: OpenAsk): AskDraft => ask.questions.map(() => ({ picks: [], text: '' }));

/** Each question's answer as the old tool words one: the choices in their order, then the typed words, joined `', '`. */
export const answersOf = (ask: OpenAsk, draft: AskDraft): (string | null)[] =>
  ask.questions.map(({ options }, i) => {
    const { picks, text } = draft[i] ?? { picks: [], text: '' };
    const parts = [...options.flatMap(({ label }) => (picks.includes(label) ? [label] : [])), ...(text.trim() === '' ? [] : [text.trim()])];
    return parts.length === 0 ? null : parts.join(', ');
  });

/** An ask's question as the sheet's card parts read one. */
export const asSheetQuestion = (ask: OpenAsk, i: number): SheetQuestion => {
  const { question, header, options, multiSelect } = ask.questions[i]!;
  return {
    id: `q${i + 1}`, revision: 1, handle: `q${i + 1}`, asker: 'main', callId: ask.id, askedAt: ask.askedAt, references: [], question, header, multiSelect,
    options: options.map(({ label, description, preview }) => ({ label, ...(description !== null && { description }), ...(preview !== null && { preview }) })),
  };
};
