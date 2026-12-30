// RW10 X9: the machine goes beside this ask (a path command), never in a place.
import * as z from 'zod';
import { HISTORY_WINDOW_MAX_ASK, HISTORY_WINDOW_MIN_ASK, HistoryAnswerSchema, HistoryFromSchema, HistoryOfSchema } from '../../graph/history-place';
import { AgentIdSchema } from '../../graph/ids';
import type { CommandSpec } from './common';

export const HistoryWindowInputSchema = z.strictObject({
  of: HistoryOfSchema,
  agent: AgentIdSchema.optional(),
  from: HistoryFromSchema,
  maxBytes: z.number().int().min(HISTORY_WINDOW_MIN_ASK).max(HISTORY_WINDOW_MAX_ASK),
});
export type HistoryWindowInput = z.infer<typeof HistoryWindowInputSchema>;

export const commands = {
  'history.window': { input: HistoryWindowInputSchema, output: HistoryAnswerSchema, owner: 'engine-host' },
} as const satisfies Record<string, CommandSpec<z.ZodType, z.ZodType>>;
export const events = {};
