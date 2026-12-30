// RW11 H3: what a store that keeps something of other machines is told of them, and how far it was told: main's by
// src/main/machines/departures.ts, a window's by src/renderer/src/lib/departures.ts, which asks main with their marks
// (`machines.departures`).
import * as z from 'zod';

/** `removed`: a state of the org listed it no more, wherever it stands now; `enrolled`: it was enrolled again, with another key. */
export const DepartureSchema = z.strictObject({ is: z.enum(['removed', 'enrolled']), name: z.string() });
export type Departure = z.infer<typeof DepartureSchema>;
/** What a store is told, by machine. */
export type Departures = ReadonlyMap<string, Departure>;

/** The state a store was told up to, and the certified machines as last seen, which no state lists. */
export const DepartureMarkSchema = z.object({ version: z.number().int().positive(), hash: z.string().min(1), certified: z.record(z.string(), z.object({ delegation: z.string(), name: z.string() })) });
export type DepartureMark = z.infer<typeof DepartureMarkSchema>;

/** A mark as a file has it, or its text; null for anything else. */
export function readMark(value: unknown): DepartureMark | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return DepartureMarkSchema.safeParse(value).data ?? null;
}

/** Whether a store marked `mark` has anything to write: something to clear, a first mark, or other certified machines to remember. */
export function hasNews(mark: DepartureMark | null, told: Departures, next: DepartureMark): boolean {
  if (mark === null || told.size > 0) return true;
  const refs = Object.keys(mark.certified);
  return refs.length !== Object.keys(next.certified).length || refs.some((ref) => next.certified[ref]?.delegation !== mark.certified[ref]!.delegation || next.certified[ref]!.name !== mark.certified[ref]!.name);
}
