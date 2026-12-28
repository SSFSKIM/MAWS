// What a machine states of a session on its `checkout` feed, `session.stated` (RW6, contract X4; docs/doperpowers/specs/
// 2026-12-27-rw6-operations-design.md, "What a machine states about a session"), to a device that lists `rl2.stated` too.
// Said by the endpoint (src/endpoint/plane-feeds.ts), read by main (src/main/sessions/stated.ts), never by a window.
import * as z from 'zod';
import { ConversationPointSchema } from './conversation';

/** Whose the session is: `yours`, this person's alone; `mark`, which moves with everything that can change it, with `yours` alone. */
export const StandingSchema = z.object({ yours: z.boolean(), mark: z.string().nullable() });
export type Standing = z.infer<typeof StandingSchema>;

/** `standing` null: not to be told now, which is not a no. `conversation`: an app session's, as its transcript shows it. `waits`: a message may wait on another Mac for this session (./waited.ts). */
export const SessionStatedSchema = z.object({ appSessionId: z.string(), standing: StandingSchema.nullable(), conversation: ConversationPointSchema.optional(), waits: z.literal(true).optional() });
export type SessionStated = z.infer<typeof SessionStatedSchema>;
