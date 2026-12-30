// X2 `ownerChannel.*` (X18; the P2-C document, Design §5, §6 and Interfaces X2): main's owner channel. `state` answers a
// session's lane and its stored marks with their states, and `changed` carries the same whole on every change. The
// card's send goes through the seam (X22), and the renderer then reports the seam's result with `answered`, from which
// main follows the answer; `cancel` withdraws an answer still in the queue or still a pending steer; `markRead` reads
// essentials. All owned by main. The UX wave, U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md,
// Interfaces §M): `folds` answers the runs of the to-human mod's file of fold summaries for a session of this machine,
// `runs: null` when a file is there that is not of the contract's shape or cannot be read (keep what you had).
import * as z from 'zod';
import { AppSessionIdSchema, MessageUuidSchema } from '../../graph/ids';
import { STORED_RUNS_MAX, StoredRunSchema } from '../../owner/folds';
import { MarkIdSchema } from '../../owner/marks';
import { AnswerOriginSchema, OwnerChannelStateSchema } from '../../owner/state';
import type { CommandSpec } from './common';

export const OwnerChannelAnsweredSchema = z.strictObject({
  appSessionId: AppSessionIdSchema,
  markId: MarkIdSchema,
  text: z.string(), // the prompt the seam sent (`answerText(head, answer)`)
  origin: AnswerOriginSchema,
  // the seam's result in X22's final shape (P2-A; 2026-10-10), its five dispositions mirrored: `held` (a trust or relay
  // card holds the message until its continuation; nothing went out) is neither a send nor a refusal; `started` says
  // the send acquired the session first
  disposition: z.enum(['sent', 'steered', 'queued', 'held', 'refused']),
  started: z.boolean(),
  messageUuid: MessageUuidSchema.optional(), // `sent`, `steered`; a result with neither id reads unconfirmed (Design §6)
  queueId: z.string().optional(), // `queued`
  reason: z.string().optional(), // `refused`: the words; `held`: the card holding it ('trust' | 'relay')
  // when the seam was called: a report later than main's late-report log reaches back (a Record again after a while)
  // is reconciled through the recovery read since then (Design §6)
  sentAt: z.iso.datetime().optional(),
});

export const commands = {
  'ownerChannel.state': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: OwnerChannelStateSchema, owner: 'machine' },
  // An unknown question (no such mark of the session, or not a question) fails `internal`, naming it.
  'ownerChannel.answered': { input: OwnerChannelAnsweredSchema, output: z.void(), owner: 'machine' },
  'ownerChannel.cancel': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, markId: MarkIdSchema }),
    output: z.strictObject({ outcome: z.enum(['cancelled', 'already_delivering', 'not_queued']) }),
    owner: 'machine',
  },
  'ownerChannel.markRead': { input: z.strictObject({ appSessionId: AppSessionIdSchema, markIds: z.union([z.array(MarkIdSchema), z.literal('all')]) }), output: z.void(), owner: 'machine' },
  // Over a link the endpoint supplies the authorized conversation. An unchanged version answers runs: null.
  'ownerChannel.folds': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, conversation: z.string().min(1).optional(), known: z.string().length(64).optional() }),
    output: z.strictObject({ runs: z.array(StoredRunSchema).max(STORED_RUNS_MAX).nullable(), version: z.string().length(64).optional() }),
    owner: 'machine',
  },
} as const satisfies Record<`ownerChannel.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'ownerChannel.changed': z.strictObject({ appSessionId: AppSessionIdSchema, state: OwnerChannelStateSchema }),
} as const satisfies Record<`ownerChannel.${string}`, z.ZodType>;
