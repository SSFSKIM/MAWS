// X2 `messages.*` (docs/doperpowers/specs/2026-12-25-inbox-design.md): the Inbox's messages, from the service that answers
// the Messages page too (src/services/messages/service.ts), so one rule says what is unread and one count is told.
import * as z from 'zod';
import { InboxOverviewSchema, MessageRepliedSchema, MessageReplySchema, MessagesMarkSchema, MessagesProjectsSchema, MessagesWithinSchema, ToldMessageSchema } from '../../messages/model';
import type { CommandSpec } from './common';

export const commands = {
  'messages.overview': { input: z.void(), output: InboxOverviewSchema, owner: 'machine' },
  // `before`: the last message the caller has of this list
  'messages.list': {
    input: z.strictObject({ projects: MessagesProjectsSchema, of: z.enum(['unread', 'read']), before: z.string().min(1).nullable(), within: MessagesWithinSchema.optional() }),
    output: z.strictObject({ messages: z.array(ToldMessageSchema.extend({ project: z.string().min(1) })), more: z.boolean() }), // newest first
    owner: 'machine',
  },
  // Answers with the counts after the mark
  'messages.read': { input: MessagesMarkSchema, output: InboxOverviewSchema, owner: 'machine' },
  'messages.reply': { input: MessageReplySchema, output: MessageRepliedSchema, owner: 'machine' },
} as const satisfies Record<`messages.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'messages.changed': z.strictObject({}), // messages were marked read or answered, on any surface that names them
} as const satisfies Record<`messages.${string}`, z.ZodType>;
