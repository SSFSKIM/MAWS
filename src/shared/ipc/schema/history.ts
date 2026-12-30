// RW10 X9: the machine goes beside this ask (a path command), never in a place.
import * as z from 'zod';
import { HISTORY_WINDOW_MAX_ASK, HISTORY_WINDOW_MIN_ASK, HistoryAnswerSchema, HistoryFindAnswerSchema, HistoryFindFromSchema, HistoryFromSchema, HistoryOfSchema } from '../../graph/history-place';
import { AgentIdSchema } from '../../graph/ids';
import type { CommandSpec } from './common';

export const HistoryWindowInputSchema = z.strictObject({
  of: HistoryOfSchema,
  agent: AgentIdSchema.optional(),
  from: HistoryFromSchema,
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

export const commands = {
  'history.find': { input: HistoryFindInputSchema, output: HistoryFindAnswerSchema, owner: 'engine-host' },
  'history.window': { input: HistoryWindowInputSchema, output: HistoryAnswerSchema, owner: 'engine-host' },
} as const satisfies Record<string, CommandSpec<z.ZodType, z.ZodType>>;
export const events = {};
