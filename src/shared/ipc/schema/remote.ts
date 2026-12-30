// X2 `remote.*` (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §K): main's remote lane B
// adapter (src/main/lane-b/remote.ts) telling the renderer about a lane B session on another machine that it streams over
// that machine's RL2 link. Owned by main and outside the wire manifest, as `machines.*` and `org.*`: main-to-renderer
// traffic between one build's halves. Ids are bare here and lifted to addresses by the IPC boundary, as every event's.
//
// - `remote.session`: one subscribed session's state at each change: the link as this device sees it (`link`), the
//   session's stream (`stream`), and every control of the session's port with the remote overlay (`controls`), closed with
//   a reason where the session on another machine can't take it yet; `reason`, when set, closes every control (the
//   machine refused this device, the link closed, the session isn't placed yet or can't be).
// - `remote.attention` (M6): the machine's attention feed, its snapshot and whether the machine is greyed.
// - `remote.openCopy` (M5a): a file of another machine opened on this Mac as a copy (A10).
// - `remote.terminal` (2026-12-23, docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md): the record of a
//   session a terminal holds on another machine, or why this app has none.
// - `remote.view` (RW4): whether what this app shows of a session on another machine, of either lane, is known to be that
//   machine's now, and why not; null once it is let go.
// - `remote.gap`: the stream went on past events it could not deliver (a relaunch's snapshot, a range the machine's
//   journal lost, an event too large to carry): the transcript draws "Earlier history isn't available" here.
import * as z from 'zod';
import { SummaryPartsSchema } from '../../sessions/summary'; // RW10 G3
import { AttentionItemSchema } from '../../graph/attention';
import { AppSessionIdSchema, AttentionIdSchema } from '../../graph/ids';
import { SessionRecordSchema } from '../../graph/session';
import { ExportAtSchema } from './library';
import { MachineRefSchema } from '../../machine/ref';
import { CommandResultEnvelopeSchema } from '../errors';
import type { CommandSpec } from './common';

// Every control a session's port names (the renderer's `session/controls/types.ts` keeps the same list), so main can say
// each one's state for a session on another machine.
export const CONTROL_KEYS = [
  'send', 'interrupt', 'answer', 'decide', 'decide.scope', 'decide.interrupt', 'decide.addDirectory',
  'model', 'mode', 'command', 'btw', 'compact', 'mcp.enable', 'mcp.disable', 'mcp.reconnect',
  'stop-agent', 'tell', 'stop-task', 'media', 'queue', 'rewind', 'forget', 'rewind-files',
  'elicitation.answer', 'subagent-rows', 'take-over', 'reopen',
] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

export const RemoteCapabilitySchema = z.union([z.strictObject({ available: z.literal(true) }), z.strictObject({ available: z.literal(false), reason: z.string() })]);
export type RemoteCapability = z.infer<typeof RemoteCapabilitySchema>;

export const MACHINE_RIGHTS = ['spawn', 'shell', 'machine-admin'] as const;

/** RW10 G10: the side threads a window names at once; it draws one beside a chat, and one in a card. */
export const SHOWN_THREADS_MAX = 4;

// The channel's bound on a message to a session on another machine, as the composer checks it before sending (M2,
// "Images"): a sealed act is at most org-protocol's MESSAGE_MAX_BYTES (4 MiB), less 64 KiB for the action's own fields, so
// the content's UTF-8 JSON stays under this. And the words for an image past it, the composer's and main's alike (main
// answers them for the link's own `too-large` refusal).
export const REMOTE_INLINE_MAX_BYTES = 4 * 1024 * 1024 - 64 * 1024;
export const REMOTE_TOO_LARGE_WORDS = 'an image larger than 2.5 MiB goes to a session on another machine as a file';
// P5 O7 M8 ("The attachment"): a send with uploads the machine refused (`malformed`, which says no reason over RL2: a
// missing, expired, foreign or oversized upload, or something else of the message), as main answers it and the composer
// shows it; since the refusal can't say which part failed, the words say the message wasn't sent and when to attach again.
export const REMOTE_UPLOAD_REFUSED_WORDS = 'The message wasn’t sent. If its attachment is more than a day old or isn’t a supported file, attach it again.';

// The link as a remote session's state carries it: its reported state, its carrier while up, the permanent verdict holding
// it down, this device's member there (null before the first `caps`) and the member's machine rights.
export const RemoteLinkStateSchema = z.strictObject({
  state: z.enum(['up', 'down', 'connecting']),
  carrier: z.enum(['direct', 'relay']).nullable(),
  refusal: z.string().nullable(),
  member: z.string().nullable(),
  rights: z.array(z.enum(MACHINE_RIGHTS)),
});
export type RemoteLinkState = z.infer<typeof RemoteLinkStateSchema>;

// opening: placing the session and starting its stream; idle: placed, not live (released, or parked); live; paused (the
// link offline past its grace, or the machine's `no-app`); gap: a discontinuity just told (`remote.gap`), until the next
// state; ended: no stream will come (the device removed, the link closed, the session not placed).
export const REMOTE_STREAM_STATES = ['opening', 'idle', 'live', 'paused', 'gap', 'ended'] as const;
export type RemoteStreamState = (typeof REMOTE_STREAM_STATES)[number];

// P5 O15 M2b (Decision Log 39): the stream's latest answer, which a republish for a link or caps change leaves as it was:
// `n` rises by one at each `subbed` (its mode, whichever subscription answered) and at each end that leaves the stream
// `idle` (`unavailable`) or `ended`; null before the first. A page that held a session's transcript through a loss reads
// the return from the first answer past the one it had seen. Additive: absent, as from main before it, is none said.
export const REMOTE_ANSWERS = ['replay', 'missing', 'snapshot', 'ended', 'unavailable'] as const;
export const RemoteAnswerSchema = z.strictObject({ n: z.number().int().positive(), mode: z.enum(REMOTE_ANSWERS) });
export type RemoteAnswer = z.infer<typeof RemoteAnswerSchema>;

// RW4 (docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md, *One owner above the link*): a session's view as the
// machine's owner in main holds it (src/main/machines/remote/owner.ts says each state). `reason`: why nothing vouches for
// it, under `unknown` and `last-known`: the channel went (`route`), the machine's own service for the session did
// (`service`), the machine runs no such session (`not-running`), it doesn't let this person see it (`access`), it did and
// no longer does (`removed`: nothing of the session is kept, here or in a window), or its subscription ended for a reason
// the machine didn't say (`ended`). `missing`: the parts of a current view the machine
// couldn't read. `verifies`: the machine is one that says when a view is current; else it stays `unverified`, and its tab
// looks and acts as before views had a state. RW5: `kept`: what is shown was kept from before the session was last let go,
// and the machine hasn't vouched for it since: nothing of it is live, whatever it says of a turn or a request.
export const VIEW_STATES = ['unknown', 'last-known', 'catching-up', 'current', 'unverified'] as const;
export const VIEW_REASONS = ['route', 'service', 'not-running', 'access', 'removed', 'ended'] as const;
export type ViewReason = (typeof VIEW_REASONS)[number];
export const RemoteViewSchema = z.strictObject({ state: z.enum(VIEW_STATES), reason: z.enum(VIEW_REASONS).nullable(), missing: z.array(z.string()), verifies: z.boolean(), kept: z.literal(true).optional() });
export type RemoteView = z.infer<typeof RemoteViewSchema>;

export const RemoteSessionSchema = z.strictObject({
  address: AppSessionIdSchema,
  link: RemoteLinkStateSchema,
  stream: z.enum(REMOTE_STREAM_STATES),
  controls: z.record(z.enum(CONTROL_KEYS), RemoteCapabilitySchema),
  reason: z.string().nullable(),
  answer: RemoteAnswerSchema.nullable().optional(),
});
export type RemoteSession = z.infer<typeof RemoteSessionSchema>;

// P5 O7 M3 ("Forwarding", Interfaces §K): a port of a machine's loopback forwarded to a listener on this Mac's
// (`127.0.0.1:<localPort>`), over the machine's link, for a program outside MAWS to load a page there (the in-app browser
// needs none since RW9 F5: src/main/browser/machine-proxy.ts).
// Open is idempotent per machine and port (the listener and its forward are kept); close ends the listener and its
// connections. The renderer names the machine in the input and invokes it on this app (a `client` command).
const ForwardTargetSchema = z.strictObject({ machine: MachineRefSchema, port: z.number().int().min(1).max(65535) });

// P5 O7 M5a ("Open a copy, and Save As of a remote artifact"; A10): a file on another machine, which "Open externally" opens
// here as a copy: a file of a session's checkout (its address, lowered at the boundary, and its path there), a library
// item's stored file (at a revision, its live one when none), or an export the machine wrote (`library.read`'s `export`).
// Main pages its bytes over the link into `<temp>/maws-remote-copies/<machine>/<sha256 of the source>/<name>` (64 MiB at
// most) and hands that copy to the OS as `files.openExternal` hands a local file (a document kind, never a program).
// `opened: false` with the reason when it is not opened (too large, a kind MAWS doesn't open outside, the OS's refusal).
export const REMOTE_COPY_MAX_BYTES = 64 * 1024 * 1024;
export const RemoteCopySourceSchema = z.union([
  z.strictObject({ appSessionId: AppSessionIdSchema, path: z.string().min(1) }),
  z.strictObject({ artifactId: z.uuid(), revision: z.number().int().nonnegative().optional() }),
  z.strictObject({ artifactId: z.uuid(), export: ExportAtSchema }),
]);
export type RemoteCopySource = z.infer<typeof RemoteCopySourceSchema>;

/**
 * Where this app stands with the record of a session a terminal holds on another machine:
 * - `reading`: the machine is being asked;
 * - `held`: `record` is the machine's, followed as it changes;
 * - `away`: the machine can't be reached; `record` is what it last said, or null;
 * - `too-old`: that machine's MAWS serves no such record: nothing was asked, and asking again changes nothing until it is
 *   updated;
 * - `no-access`: the signed-in member may not view the session there;
 * - `not-known`: that machine's index has no record of it (yet: it is asked again, slowly);
 * - `failed`: the read failed; it is asked again by itself.
 */
export const TERMINAL_STANDINGS = ['reading', 'held', 'away', 'too-old', 'no-access', 'not-known', 'failed'] as const;
export type TerminalStanding = (typeof TERMINAL_STANDINGS)[number];

// `place`: the row the reader had at the top and how far into it they were, or null for the end
const SavedShape = { asOf: z.iso.datetime(), place: z.strictObject({ anchor: z.string().min(1).max(300), within: z.number() }).nullable(), text: z.string().max(2 * 1024 * 1024) };

export const commands = {
  'remote.forward.open': { input: ForwardTargetSchema, output: z.strictObject({ localPort: z.number().int().min(1).max(65535) }), owner: 'main' },
  'remote.forward.close': { input: ForwardTargetSchema, output: z.void(), owner: 'main' },
  // open (UX wave U6f, the branch review, Decision Log 33 (3)): as `layout.frameFile`'s, the person opened the protected
  // folder a session's file lies in on that machine, sent under the same test as the tab's reads, from an app page alone
  // (main's guard); main passes it into the copy's act there and nowhere else
  'remote.openCopy': { input: z.strictObject({ machine: MachineRefSchema, source: RemoteCopySourceSchema, open: z.literal(true).optional() }), output: z.strictObject({ opened: z.boolean(), message: z.string().nullable() }), owner: 'main' },
  // RW6: the end of a send or a Stop to a session on another machine that main answered while the machine was still being
  // asked about it (the error's `issues.pending` names it). Answers once the end is known, however late, with the
  // command's own result as main would have given it. A page reload loses the name; the act goes on without it.
  'remote.outcome': { input: z.strictObject({ act: z.string().min(1) }), output: CommandResultEnvelopeSchema, owner: 'main' },
  // RW10 G3: the sessions this window's reply fields are in now, of other machines and in no tab, the newest last; main
  // follows them so long (main/lane-b/replying.ts). `to`: their addresses, plain strings, neither lowered nor routed.
  'remote.replying': { input: z.strictObject({ to: z.array(z.string().min(1)).max(2) }), output: z.void(), owner: 'main' },
  // RW10 G10: the side threads on other machines this window draws now, in their chats' Side pane or in a comment's card;
  // main follows each as it does a tab's (main/lane-b/remote-interest.ts), and lets go of what a window no longer names.
  'remote.showing': { input: z.strictObject({ threads: z.array(z.string().min(1)).max(SHOWN_THREADS_MAX) }), output: z.void(), owner: 'main' },
  // RW5: the copy this Mac's disk holds of a session's recent conversation (main/sessions/saved.ts), as JSON of its events
  // (@shared/sessions/saved), and when it was last its machine's word; null for none. It answers once it is known whose
  // the copy is, and once the person has answered macOS where the Keychain asks. `of`: the session's address as a window
  // names it, a plain string, so that it is neither lowered nor routed to that machine.
  'remote.saved': { input: z.strictObject({ of: z.string().min(1) }), output: z.strictObject({ copy: z.strictObject(SavedShape).nullable() }), owner: 'main' },
  // What a copy of the session may be kept under now, as a word that is another one after every change of whose the session
  // is, of who is signed in here and of its machine's keys; null while nothing may be. `remote.kept` tells of each change.
  'remote.keeps': { input: z.strictObject({ of: z.string().min(1), lane: z.enum(['A', 'B']) }), output: z.strictObject({ under: z.string().nullable() }), owner: 'main' },
  // The conversation as a window draws it now, its machine's word, for main to keep where it may. `under`: what
  // `remote.keeps` said as those rows were read; main refuses one that is not so any more.
  'remote.save': { input: z.strictObject({ of: z.string().min(1), under: z.string().min(1), ...SavedShape }), output: z.void(), owner: 'main' },
} as const satisfies Record<`remote.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'remote.session': RemoteSessionSchema,
  // `watch` (a terminal session's): the `laneA.watch` it is the view of, which one window alone draws
  'remote.view': z.strictObject({ appSessionId: AppSessionIdSchema, watch: z.string().optional(), view: RemoteViewSchema.nullable() }),
  // `record` non-null under `held` and maybe `away` alone; its `appId` is the session's own here, whatever the machine's
  // index calls it. Said at each change, and again at the window's `session.get` of the session
  'remote.terminal': z.strictObject({ appSessionId: AppSessionIdSchema, standing: z.enum(TERMINAL_STANDINGS), record: SessionRecordSchema.nullable() }),
  // `at`: where in the launch the gap ends, its next event the first at or after it (a lost range's `missing`, an event
  // too large to carry); absent, before the launch's first event (a relaunch's `snapshot`) or where it was told
  'remote.gap': z.strictObject({ appSessionId: AppSessionIdSchema, launchId: z.string(), at: z.strictObject({ seq: z.number().int(), idx: z.number().int().optional() }).optional() }),
  // M2's milestone review: a remote session's history window too large for the channel, which main's read can't page
  // until M4 (acceptance 12), said just before main answers that read `historyUnavailable`: `newest`, a parked session's
  // newest window (the engine host's disk read); `older`, an older page (or a seek, a subagent's slice). The renderer's
  // bar for that answer says the history can't be shown here yet (new messages still appear), not that it is lost.
  'remote.historyTooLarge': z.strictObject({ appSessionId: AppSessionIdSchema, window: z.enum(['newest', 'older']) }),
  // P5 O7 M8 (m8-3's task review): the session's stream opened again after a break (the link resubscribed, or the
  // machine ended it `behind`), so a notice a panel lists by may have been lost on the way. Main makes the task list,
  // the subagents and the workflow runs list again with their own change events; this is the word for a panel that has
  // none (the side questions: their store lists `side.question.list` again on it).
  'remote.reopened': z.strictObject({ appSessionId: AppSessionIdSchema }),
  // P5 O7 M4 ("Uploads in parts"): a `files.upload` to a session on another machine crosses as parts, each its own act;
  // after each lands (and once before the first), how far one file of the call has come: `file`, its index in the call's
  // `files`; `sent` of `parts` landed. The composer's chip for that file shows it.
  'remote.upload': z.strictObject({ appSessionId: AppSessionIdSchema, file: z.number().int().nonnegative(), name: z.string(), sent: z.number().int().nonnegative(), parts: z.number().int().positive() }),
  // RW5: the copy this Mac kept of a session went, or every one (null): it may not be shown any more.
  'remote.unsaved': z.strictObject({ of: z.string().nullable() }),
  // What `remote.keeps` answers of a session some window asked about, changed.
  'remote.kept': z.strictObject({ of: z.string(), under: z.string().nullable() }),
  // P5 O7 M6 ("The feed"): every item of the machine's sessions this member views, as its `attention` feed says them,
  // replacing the machine's whole partition; each change after it is the session's `attention.changed` from the machine.
  // `greyed`: the machine is offline (its link `down`), so these are its items as last known, out of the badge; said
  // again at the link's `down` with the items it holds, and false from the next snapshot on. A machine whose feed ended
  // for good (the roster dropped it, an endpoint without the feed) is said once with no items.
  // `reported` (RW8): these are the machine's own word, its snapshot and what came after; absent while they are not (its
  // feed not open yet, none on its channel, greyed, gone), when what waits there is not known.
  // The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): what a machine's copy at the
  // hub adds. `answerable`: of a greyed machine's items, those that can be answered now all the same, so they are drawn and
  // counted as an awake machine's. `stored`: the question records whose sheet the store draws now, by their storage
  // session, the row each stands on, the questions the copy still lists that a later word settled, and those only the
  // link has. Absent where the store adds nothing.
  'remote.attention': z.strictObject({
    machine: MachineRefSchema,
    items: z.array(AttentionItemSchema),
    greyed: z.boolean(),
    reported: z.literal(true).optional(),
    answerable: z.array(AttentionIdSchema).optional(),
    stored: z.array(z.strictObject({ session: z.string().min(1), row: AppSessionIdSchema, settled: z.array(z.string()), beside: z.array(z.string()) })).optional(),
  }),
  // RW10 G3 (docs/protocol/session-summaries.md): what the rows of a machine's sessions say, for a member who views them.
  // `whole`: everything known of the machine, in place of what was; else the parts that changed, and the sessions `gone`.
  // `current`: it is the machine's word as it changes; false once its link or its feed is gone, when what was said is as of
  // `at`, by that machine's clock (null: it never said anything).
  'remote.summaries': z.strictObject({
    machine: MachineRefSchema,
    current: z.boolean(),
    at: z.string().nullable(),
    whole: z.literal(true).optional(),
    sessions: z.array(SummaryPartsSchema.partial().extend({ appSessionId: AppSessionIdSchema }).strict()),
    gone: z.array(AppSessionIdSchema),
  }),
} as const satisfies Record<`remote.${string}`, z.ZodType>;
