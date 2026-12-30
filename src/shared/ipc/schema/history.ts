// RW10 X9: the machine goes beside this ask (a path command), never in a place.
import * as z from 'zod';
import { HISTORY_WINDOW_MAX_ASK, HISTORY_WINDOW_MIN_ASK, HistoryAnswerSchema, HistoryFindAnswerSchema, HistoryFindFromSchema, HistoryFromSchema, HistoryOfSchema } from '../../graph/history-place';
import { AgentIdSchema, EventIdSchema, MessageUuidSchema, SessionIdSchema, TaskIdSchema, ToolUseIdSchema } from '../../graph/ids';
import type { CommandSpec } from './common';

export const HistoryWindowInputSchema = z.strictObject({
  of: HistoryOfSchema,
  agent: AgentIdSchema.optional(),
  from: HistoryFromSchema,
  results: z.literal(true).optional(), // include the identity of omitted items only when asked
  ended: z.literal(true).optional(), // endpoint to reader only: the device has no say in this
  maxBytes: z.number().int().min(HISTORY_WINDOW_MIN_ASK).max(HISTORY_WINDOW_MAX_ASK),
});
export type HistoryWindowInput = z.infer<typeof HistoryWindowInputSchema>;

export const HistoryFindInputSchema = z.strictObject({
  of: HistoryOfSchema,
  agent: AgentIdSchema.optional(),
  words: z.string().min(1).max(4096),
  direction: z.enum(['earlier', 'later']),
  from: HistoryFindFromSchema,
});
export type HistoryFindInput = z.infer<typeof HistoryFindInputSchema>;

// X10: no path or fallback session. The host reads the event, not the client's account of its content.
export const RESULTS_CAPABILITY = 'rl2.results';
export const RESULT_BYTES = 512 * 1024; // fits the channel even after worst-case JSON escaping
export const ResultRefSchema = z.strictObject({
  of: z.strictObject({ conversation: SessionIdSchema }),
  agent: AgentIdSchema.optional(),
  branch: z.string().min(1).max(512).optional(),
  item: z.discriminatedUnion('is', [
    z.strictObject({ is: z.literal('spill'), toolUseId: ToolUseIdSchema }),
    z.strictObject({ is: z.literal('job'), taskId: TaskIdSchema, toolUseId: ToolUseIdSchema.optional() }),
    z.strictObject({ is: z.literal('event'), event: EventIdSchema, digest: z.string().regex(/^[a-f0-9]{64}$/).optional() }),
    z.strictObject({ is: z.literal('message'), message: MessageUuidSchema }),
    z.strictObject({ is: z.literal('call'), kind: z.enum(['tool.result', 'tool.use']), toolUseId: ToolUseIdSchema }),
  ]),
});
export type ResultRef = z.infer<typeof ResultRefSchema>;
export const ResultReadSchema = ResultRefSchema.extend({
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive().max(RESULT_BYTES),
  version: z.string().min(1).max(256).optional(),
  tail: z.literal(true).optional(),
}).refine(ask => ask.tail ? ask.offset === 0 && !ask.version : ask.offset === 0 || !!ask.version);
export type ResultRead = z.infer<typeof ResultReadSchema>;
export const ResultAnswerSchema = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('part'), content: z.string().max(RESULT_BYTES + 3), offset: z.number().int().nonnegative(), length: z.number().int().nonnegative().max(RESULT_BYTES + 3), bytes: z.number().int().nonnegative(), version: z.string().min(1).max(256), truncated: z.boolean() }),
  z.strictObject({ is: z.literal('changed') }),
  z.strictObject({ is: z.literal('gone'), why: z.string() }),
  z.strictObject({ is: z.literal('reading'), share: z.number().min(0).max(1) }),
  z.strictObject({ is: z.literal('stale') }),
  z.strictObject({ is: z.literal('unread') }),
  z.strictObject({ is: z.literal('unavailable') }),
]);
export type ResultAnswer = z.infer<typeof ResultAnswerSchema>;

export const commands = {
  'history.find': { input: HistoryFindInputSchema, output: HistoryFindAnswerSchema, owner: 'engine-host' },
  'history.result': { input: ResultReadSchema, output: ResultAnswerSchema, owner: 'engine-host' },
  'history.window': { input: HistoryWindowInputSchema, output: HistoryAnswerSchema, owner: 'engine-host' },
} as const satisfies Record<string, CommandSpec<z.ZodType, z.ZodType>>;
export const events = {};
