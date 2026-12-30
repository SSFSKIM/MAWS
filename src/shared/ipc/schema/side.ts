// X2 `side.*` (P1 interface ledger §5; E3 execution document, Interfaces "IPC" and Design §9): anchored comments and
// side questions. Main owns the two that launch or steer a session (`side.thread.open` forks the parent with the
// anchored first message and answers C10's StartOutcome, the child's id in it, as `session.fork` does;
// `side.sendToMain` steers or sends the parent the anchored comment); the engine host owns the side-question log
// (`session.sideQuestion` keeps its name and gains the log's `history`). The text caps are the security caps: what the
// renderer sends main is text to the model, and the one path main opens is the screenshot's, validated there.
import * as z from 'zod';
import { MAX_SEND_IMAGE_BYTES } from '../../engine/session-state-store'; // RW10 G10
import { AnchorSchema, AnchorScreenshotSchema } from '../../anchor/anchor';
import { ContentBlockSchema } from '../../graph/events'; // UX wave U5a
import { AppSessionIdSchema, MessageUuidSchema } from '../../graph/ids';
import { StartOutcomeSchema } from '../../sessions/setup';
import { SideExchangeSchema } from '../../side/question';
import type { CommandSpec } from './common';

// The caps, exported so a promotion clips its exchanges to them rather than being refused whole
export const SIDE_QUESTION_CAP = 20_000;
export const SIDE_ANSWER_CAP = 100_000;
const CommentTextSchema = z.string().max(SIDE_QUESTION_CAP);
// `response` is the engine's answer, capped as the renderer's every text is (M1's review); fifty of them can still exceed
// the 1 MiB send bound, so `side.thread.open` checks the built promotion against it before it launches anything
export const SideAnsweredExchangeSchema = z.strictObject({ question: CommentTextSchema, response: z.string().max(SIDE_ANSWER_CAP) });
export type SideAnsweredExchange = z.infer<typeof SideAnsweredExchangeSchema>;

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, Interfaces §B): one comment of a pass, as
// `side.thread.open`'s `more` and `side.comment.content`'s `comments` carry it; a message holds at most twenty
// (`MESSAGE_COMMENTS_MAX` in src/shared/anchor/message.ts)
const PassCommentSchema = z.strictObject({ anchor: AnchorSchema, text: CommentTextSchema, screenshot: AnchorScreenshotSchema.nullable() });
// RW10 G10: a screenshot itself, for a thread on another machine, where this Mac's path names nothing: main puts it in the
// place of `screenshot` as the thread is asked for there (src/main/lane-b/remote-side.ts), and the machine takes no path
// (src/endpoint/offers.ts). A window sends none.
export const SidePictureSchema = z.strictObject({ mediaType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']), data: z.base64().max(4 * Math.ceil(MAX_SEND_IMAGE_BYTES / 3)) });
export type SidePicture = z.infer<typeof SidePictureSchema>;
const ThreadCommentSchema = PassCommentSchema.extend({ picture: SidePictureSchema.optional() });

// What a side thread opens from: a comment on an anchor (the composer's Side thread), or the answered `/btw`
// exchanges promoted ("Continue as a side thread") with what the human typed beside them. UX wave U5a: a comment's
// `more`, the pass's later comments, oldest first; absent, the input and the thread's first message are as before.
export const SideThreadFromSchema = z.discriminatedUnion('kind', [
  ThreadCommentSchema.extend({ kind: z.literal('comment'), more: z.array(ThreadCommentSchema).min(1).max(19).optional() }),
  z.strictObject({ kind: z.literal('btw'), exchanges: z.array(SideAnsweredExchangeSchema).min(1).max(50), text: CommentTextSchema.nullable() }),
]);
export type SideThreadFrom = z.infer<typeof SideThreadFromSchema>;

export const SendToMainDispositionSchema = z.enum(['steered', 'sent', 'queued']);
export type SendToMainDisposition = z.infer<typeof SendToMainDispositionSchema>;

export const commands = {
  'side.thread.open': { input: z.strictObject({ appSessionId: AppSessionIdSchema, from: SideThreadFromSchema }), output: StartOutcomeSchema, owner: 'machine' },
  // A turn running → a `next` steer; otherwise a send through the app queue (`queued` when it waits there). Refusals:
  // `invalid_input` naming the screenshot's reason, `internal` with the host's refusal verbatim.
  'side.sendToMain': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, anchor: AnchorSchema, text: CommentTextSchema, screenshot: AnchorScreenshotSchema.nullable() }),
    output: z.strictObject({ messageUuid: MessageUuidSchema.nullable(), disposition: SendToMainDispositionSchema }),
    owner: 'machine',
  },
  // UX wave U5a (decision 2, Interfaces §B.2): the content of a send to the main conversation, `[images…, text]`, built
  // by the app's main process from the comments alone: the screenshots are files of this Mac whatever machine the
  // session is on, so the input names no session, and `<userData>` is the one root a screenshot may lie under. Graded `client`: never on a machine
  // link. A refused screenshot is `invalid_input` at `comments.<i>.screenshot`.
  'side.comment.content': {
    input: z.strictObject({ comments: z.array(PassCommentSchema).min(1).max(20) }),
    output: z.strictObject({ content: z.array(ContentBlockSchema) }),
    owner: 'main',
  },
  // E11 F2b (Q4, owner-decided): the comment composer's thumbnail of a producer's screenshot, read by main through the
  // send's own checks (under `<userData>/` or the session's directories, a regular image of at most 5 MiB); a refusal is
  // `invalid_input` naming the screenshot's reason, and the composer then shows the screenshot's size in words.
  'side.screenshot.preview': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, screenshot: AnchorScreenshotSchema }),
    output: z.strictObject({ dataUrl: z.string() }),
    owner: 'machine',
  },
  // The session's side questions, oldest first (none for a session this host does not hold).
  'side.question.list': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ exchanges: z.array(SideExchangeSchema) }), owner: 'engine-host' },
  // A new side conversation: answered and failed exchanges go; pending ones stay, so their completions find them.
  'side.question.clear': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({}), owner: 'engine-host' },
} as const satisfies Record<`side.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {} as const satisfies Record<`side.${string}`, z.ZodType>;
