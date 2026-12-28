// Where a conversation stands, as it is said (RW6): the statement alone, which a window's build may load. What moves it and
// how it is read are ./point.ts's.
import * as z from 'zod';

export const ConversationPointSchema = z.object({ name: z.string().nullable(), mark: z.string().nullable() });
export type ConversationPoint = z.infer<typeof ConversationPointSchema>;
export const UNSAID: ConversationPoint = { name: null, mark: null };
